import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { requireStepUp, stepUpSince, type StepUpProof } from "@/lib/step-up/step-up.server";
import { hashPin } from "./hash.server";
import { PIN_EXECUTION_ENABLED, PIN_RESET_HOLD_HOURS, methodAfterFirstPin, pinLinkFresh, pinProblem } from "./rules";

/** When the member's current wallet link was made (PINs are set/changed only right after a link). */
async function activeLinkCreatedMs(userId: string): Promise<number | null> {
  const { data } = await supabaseAdmin.from("hme_links").select("created_at").eq("user_id", userId).eq("status", "active")
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  return data?.created_at ? Date.parse(data.created_at) : null;
}

export async function myPinStatus(userId: string) {
  const { applyDueHold } = await import("./method.server");
  await applyDueHold(userId);
  const { data: hold } = await supabaseAdmin.from("approval_pin_holds").select("apply_after").eq("user_id", userId).eq("status", "pending").maybeSingle();
  // Deliberately never select the salt or hash for a browser-facing read.
  const { data, error } = await supabaseAdmin.from("approval_pins").select("revision").eq("user_id", userId).maybeSingle();
  if (error) throw new Error("Couldn't check your PIN. Try again.");
  const linkMs = await activeLinkCreatedMs(userId);
  const linkFresh = pinLinkFresh(linkMs, Date.now(), Date.now());
  return { configured: data != null, revision: data?.revision ?? 0, executionEnabled: PIN_EXECUTION_ENABLED, linkFresh, heldUntil: hold?.apply_after ?? null };
}

export async function savePin(p: {
  userId: string; claims: unknown; pin: string; revision: number; intent: string | null; proof: StepUpProof; pepper: string;
  currentPin: string | null; forgot: boolean;
}) {
  const problem = pinProblem(p.pin);
  if (problem) throw new Error(problem);
  // This confirmation has its OWN purpose; wallet/link/chat proofs cannot enroll a PIN.
  const since = await stepUpSince(p.userId, "approval_pin", { kind: "intent", token: p.intent });
  if (since == null) throw new Error("Open PIN setup again before saving.");
  const state = await myPinStatus(p.userId);
  if (state.revision !== p.revision) throw new Error("Your PIN changed in another window. Refresh and try again.");
  if (!pinLinkFresh(await activeLinkCreatedMs(p.userId), since, Date.now())) {
    throw new Error("Link your wallet again, then set your PIN within 15 minutes.");
  }
  if (p.pepper.length < 64) throw new Error("PIN setup is unavailable right now.");
  // Unconfirmed callers cannot repeatedly invoke the expensive hash.
  await requireStepUp(p.userId, p.claims, "approval_pin", p.proof, since);
  const result = await hashPin(p.pin, p.userId, p.pepper);
  const { warnOwner, checkPin, approvalSetup } = await import("./method.server");
  if (p.revision > 0) {
    // Audit PA2: replacing a PIN needs the old one; without it the new PIN waits 24 hours with a cancel link.
    if (p.forgot) {
      const { randomBytes, createHash } = await import("node:crypto");
      const token = randomBytes(32).toString("hex");
      const { data: at, error } = await supabaseAdmin.rpc("hold_pin_reset", {
        _user_id: p.userId, _from_revision: p.revision, _salt: result.salt, _hash: result.hash, _scheme: result.scheme,
        _token_hash: createHash("sha256").update(token).digest("hex"), _hours: PIN_RESET_HOLD_HOURS,
      });
      if (error || !at) throw new Error(error?.message.includes("already waiting") ? "A PIN reset is already waiting. Cancel it first." : "Couldn't start the reset. Refresh and try again.");
      const { SITE } = await import("@/lib/email/components");
      await warnOwner(p.userId, "A reset of your Seeds PIN was requested",
        `Someone asked to reset your Seeds PIN. The new PIN starts ${new Date(at).toUTCString()}. If this wasn't you, cancel it now: ${SITE}/pin-reset-cancel?token=${token}`);
      const s = await myPinStatus(p.userId);
      return s;
    }
    if (!p.currentPin) throw new Error("Enter your current PIN, or choose \"I forgot my PIN\".");
    const c = await checkPin(p.userId, p.currentPin, p.pepper);
    if (c.result === "locked") throw new Error("Your Seeds PIN is locked for an hour after 5 wrong tries.");
    if (c.result !== "ok") throw new Error("Your current PIN isn't right.");
  }
  const { data, error } = await supabaseAdmin.rpc("set_approval_pin", {
    _user_id: p.userId, _expected_revision: p.revision, _salt: result.salt, _hash: result.hash, _scheme: result.scheme,
  });
  if (error || data == null) throw new Error("Couldn't save your PIN. Refresh and confirm it's you again.");
  await warnOwner(p.userId, p.revision === 0 ? "Your Seeds PIN was created" : "Your Seeds PIN was changed", p.revision === 0 ? "A Seeds PIN now approves trades and sends from your account." : "Your old Seeds PIN no longer works.");
  if (p.revision === 0) {
    // Audit PA3: a first PIN defaults to "both" (PIN + tap) when Telegram is ready.
    const setup = await approvalSetup(p.userId);
    const next = methodAfterFirstPin(setup.chosen, setup.telegramReady);
    if (next !== setup.chosen) {
      await supabaseAdmin.from("profiles").update({ trade_approval_method: next }).eq("id", p.userId);
      await supabaseAdmin.from("approval_pin_events").insert({ user_id: p.userId, action: "method_changed", revision: data, detail: `${setup.chosen}->${next} (first PIN default)` });
    }
  }
  return { ...(await myPinStatus(p.userId)), revision: data };
}

/** Cancel a waiting "forgot PIN" reset with the link from the email/Telegram note. */
export async function cancelHoldByToken(token: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(token)) return false;
  const { createHash } = await import("node:crypto");
  const { data } = await supabaseAdmin.rpc("cancel_pin_hold", { _token_hash: createHash("sha256").update(token).digest("hex") });
  return data === true;
}

export async function cancelMyHold(userId: string) {
  const { data } = await supabaseAdmin.rpc("cancel_my_pin_hold", { _user_id: userId });
  if (data === true) {
    const { warnOwner } = await import("./method.server");
    await warnOwner(userId, "The reset of your Seeds PIN was cancelled", "The waiting Seeds PIN reset was cancelled. Your old PIN still works.");
  }
  return myPinStatus(userId);
}
