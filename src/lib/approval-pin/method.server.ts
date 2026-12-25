import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { effectiveMethod, canApprove, pinOpenTo, type TradeApprovalMethod } from "./rules";

/** The member's approval setup, read live (never cached). */
export async function approvalSetup(userId: string) {
  await applyDueHold(userId);
  const [{ data: prof }, { data: pin }, { isTesterUser }] = await Promise.all([
    supabaseAdmin.from("profiles").select("trade_approval_method, telegram_verified, telegram_chat_id").eq("id", userId).maybeSingle(),
    supabaseAdmin.from("approval_pins").select("revision, locked_until").eq("user_id", userId).maybeSingle(),
    import("@/lib/ai/execute.server"),
  ]);
  const tester = await isTesterUser(userId);
  const chat = prof?.telegram_verified === true && prof.telegram_chat_id ? String(prof.telegram_chat_id) : null;
  const { chatTrusted } = await import("@/lib/step-up/step-up.server");
  const telegramReady = chat != null && (await chatTrusted(userId, chat));
  const pinSet = pin != null;
  const chosen = (prof?.trade_approval_method ?? "telegram") as TradeApprovalMethod;
  const method = effectiveMethod({ chosen, tester, pinSet });
  const lockedUntil = pin?.locked_until && Date.parse(pin.locked_until) > Date.now() ? pin.locked_until : null;
  return { chosen, method, tester, pinOpen: pinOpenTo(tester), pinSet, lockedUntil, telegramReady, chatId: chat, canApprove: canApprove(method, telegramReady) };
}

/** Drop-in for the old "telegram_verified" send gates: true when the member can approve a send their chosen way. */
export async function canApproveSends(userId: string): Promise<boolean> {
  return (await approvalSetup(userId).catch(() => null))?.canApprove === true;
}

/** Apply a "forgot PIN" reset whose 24-hour wait is over (stale if the PIN changed since). */
export async function applyDueHold(userId: string) {
  const { data } = await supabaseAdmin.rpc("apply_due_pin_hold", { _user_id: userId });
  if (data === "applied") await warnOwner(userId, "Your new Seeds PIN is now active", "Your new Seeds PIN from the 24-hour reset is now active.");
}

export type PinCheck = "ok" | "wrong" | "locked" | "no_pin";

/** One PIN try. The try is counted before the hash is compared (5 wrong → 1 hour lock). */
export async function checkPin(userId: string, pin: string, pepper: string): Promise<{ result: PinCheck; lockedUntil?: string | null }> {
  if (!/^\d{6}$/.test(pin) || pepper.length < 64) return { result: "wrong" };
  await applyDueHold(userId);
  const { data, error } = await supabaseAdmin.rpc("begin_pin_attempt", { _user_id: userId });
  if (error) return { result: "no_pin" };
  const r = (data as Array<{ salt: string | null; pin_hash: string | null; revision: number; locked_until: string | null }>)[0];
  if (!r) return { result: "no_pin" };
  if (r.locked_until || !r.salt || !r.pin_hash) return { result: "locked", lockedUntil: r.locked_until };
  const { hashPin } = await import("./hash.server");
  let ok = false;
  try {
    const h = await hashPin(pin, userId, pepper, r.salt);
    ok = timingSafeEqual(h.hash, r.pin_hash);
  } catch { ok = false; }
  await supabaseAdmin.rpc("finish_pin_attempt", { _user_id: userId, _revision: r.revision, _ok: ok });
  if (ok) return { result: "ok" };
  const { data: after } = await supabaseAdmin.from("approval_pins").select("locked_until").eq("user_id", userId).maybeSingle();
  const lockedUntil = after?.locked_until && Date.parse(after.locked_until) > Date.now() ? after.locked_until : null;
  if (lockedUntil) await warnOwner(userId, "Your Seeds PIN is locked for 1 hour", "Your Seeds PIN was entered wrong 5 times, so PIN approvals are locked for 1 hour.");
  return { result: lockedUntil ? "locked" : "wrong", lockedUntil };
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Email + Telegram note about a PIN or approval change, so the owner notices someone else doing it. `headline` is a full sentence without a full stop. */
export async function warnOwner(userId: string, headline: string, line: string) {
  const { emailAccountNotice } = await import("@/lib/email/send.server");
  const { securityNotice } = await import("@/lib/email/notices");
  await emailAccountNotice(userId, securityNotice(headline, line, "sign out of Honest.Money everywhere and contact support@honest.money.")).catch(() => undefined);
  // Security notes go out whatever the member's alert preferences are.
  const { data } = await supabaseAdmin.from("profiles").select("telegram_chat_id, telegram_verified").eq("id", userId).maybeSingle();
  if (data?.telegram_verified && data.telegram_chat_id) {
    const { sendTelegram } = await import("@/lib/telegram.server");
    await sendTelegram(String(data.telegram_chat_id), `🔐 ${line}\nIf this wasn't you, sign out of Honest.Money everywhere and contact support@honest.money.`).catch(() => undefined);
  }
}

/** Change the trade approval choice. Needs "confirm it's you" (email or 2FA) — enforced by the caller. */
export async function saveMethod(userId: string, method: TradeApprovalMethod, currentPin: string | null, pepper: string) {
  const s = await approvalSetup(userId);
  const { methodChangeProblem, methodChangeNeedsPin } = await import("./rules");
  const problem = methodChangeProblem({ method, tester: s.tester, pinSet: s.pinSet, telegramReady: s.telegramReady });
  if (problem) throw new Error(problem);
  if (s.chosen === method) return approvalSetup(userId);
  // Audit PA1: email/Telegram alone (an unlocked phone) can't switch the PIN off.
  if (methodChangeNeedsPin({ pinSet: s.pinSet, from: s.chosen, to: method })) {
    if (!currentPin) throw new Error("Enter your current Seeds PIN to make this change.");
    const c = await checkPin(userId, currentPin, pepper);
    if (c.result === "locked") throw new Error("Your Seeds PIN is locked for an hour after 5 wrong tries.");
    if (c.result !== "ok") throw new Error("That PIN isn't right.");
  }
  const { error } = await supabaseAdmin.from("profiles").update({ trade_approval_method: method }).eq("id", userId);
  if (error) throw new Error("Couldn't save your choice. Try again.");
  const { data: pin } = await supabaseAdmin.from("approval_pins").select("revision").eq("user_id", userId).maybeSingle();
  await supabaseAdmin.from("approval_pin_events").insert({ user_id: userId, action: "method_changed", revision: pin?.revision ?? 1, detail: `${s.chosen}->${method}` });
  const label = method === "pin" ? "Seeds PIN" : method === "both" ? "Seeds PIN and Telegram tap" : "Telegram tap";
  await warnOwner(userId, "The way your Seeds trades are approved was changed", `Your Seeds trades are now approved with: ${label}.`);
  return approvalSetup(userId);
}
