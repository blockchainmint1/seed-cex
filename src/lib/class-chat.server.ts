import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { adminUnlocked, hasAdminRole } from "./admin-guard";
import { confirmedClassSeat } from "./ignite-registration";
import { chatAccess } from "./class-chat-rules";

type Ctx = { supabase: any; userId: string; claims?: unknown };

/** Resolve the class and the caller's standing in its chat. Throws when they have no access. */
export async function chatStanding(ctx: Ctx, classId: string) {
  const { loadClass } = await import("./ignite-classes.server");
  const cls = await loadClass({ id: classId });
  if (!cls) throw new Error("Class not found");
  const { data: reg } = await ctx.supabase.from("ignite_registrations").select("status, class_id").eq("user_id", ctx.userId).maybeSingle();
  const registered = confirmedClassSeat(reg, classId);
  const isAdmin = await hasAdminRole(ctx);
  if (!chatAccess(registered, isAdmin)) throw new Error("This chat is for students of this class.");
  const teamBadge = isAdmin && (await adminUnlocked(ctx));
  return { slug: cls.slug as string, name: String(cls.name ?? cls.slug), isAdmin, teamBadge };
}

export async function logChatEvent(slug: string, actor: string, action: string, extra: { message_id?: string; target_user?: string; note?: string }) {
  await supabaseAdmin.from("class_chat_events").insert({ class_slug: slug, actor_id: actor, action, ...extra });
}

import { DEFAULT_CHAT_PREFS, wantsOnTelegram, type ChatKind } from "./class-chat-rules";

const SITE = "https://seeds.honest.money";
const CHAT_TG_BATCH = 10;
const CHAT_TG_GAP_MS = 1000;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Send one class chat message to every student/admin of the class who chose this kind on Telegram. Best effort. */
export async function fanOutToTelegram(input: { classId: string; slug: string; className: string; authorId: string; authorName: string; team: boolean; body: string; kind: ChatKind }) {
  try {
    const { telegramConfigured, sendTelegram } = await import("./telegram.server");
    if (!telegramConfigured()) return;
    const [{ data: regs }, { data: admins }, { data: prefs }] = await Promise.all([
      supabaseAdmin.from("ignite_registrations").select("user_id").eq("class_id", input.classId).eq("status", "confirmed"),
      supabaseAdmin.from("user_roles").select("user_id").eq("role", "admin"),
      supabaseAdmin.from("class_chat_prefs").select("user_id, announcements, team, students").eq("class_slug", input.slug),
    ]);
    const ids = [...new Set([...(regs ?? []), ...(admins ?? [])].map((r) => r.user_id as string))].filter((id) => id !== input.authorId);
    const prefMap = new Map((prefs ?? []).map((p) => [p.user_id, p]));
    const wanted = ids.filter((id) => wantsOnTelegram(prefMap.get(id) ?? DEFAULT_CHAT_PREFS, input.kind));
    if (!wanted.length) return;
    const { data: profs } = await supabaseAdmin.from("profiles").select("telegram_chat_id, telegram_verified").in("id", wanted);
    const chats = (profs ?? []).filter((p) => p.telegram_verified === true && p.telegram_chat_id).map((p) => String(p.telegram_chat_id));
    const head = input.kind === "announcement" ? "📣 <b>Class announcement</b>" : "💬 <b>Class chat</b>";
    const body = input.body.length > 600 ? `${input.body.slice(0, 600)}…` : input.body;
    const text = `${head} · ${esc(input.className)}\n<b>${esc(input.authorName)}</b>${input.team ? " (Seeds team)" : ""}:\n${esc(body)}\n\nReply on Seeds — the team never asks you to send coins here.`;
    const markup = { inline_keyboard: [[{ text: "Open class chat", url: `${SITE}/to-the-moon/${encodeURIComponent(input.slug)}` }]] };
    // Audit TG1: shared per-minute budget (student copies only) + paced batches, so chat never crowds out approval taps.
    const { data: granted } = await supabaseAdmin.rpc("claim_class_chat_tg", { _n: chats.length, _student: input.kind === "student" });
    const send = chats.slice(0, Math.max(0, Number(granted ?? 0)));
    for (let i = 0; i < send.length; i += CHAT_TG_BATCH) {
      if (i > 0) await new Promise((r) => setTimeout(r, CHAT_TG_GAP_MS));
      await Promise.allSettled(send.slice(i, i + CHAT_TG_BATCH).map((c) => sendTelegram(c, text, markup)));
    }
  } catch (err) {
    console.error("class chat telegram fan-out failed", err);
  }
}
