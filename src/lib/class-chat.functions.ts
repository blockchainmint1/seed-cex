import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { CHAT_MAX_LEN, CHAT_PAGE, DEFAULT_CHAT_PREFS, POST_REFUSALS, canPostChat, chatDisplayName, chatKind, cleanChatBody } from "./class-chat-rules";
import { chatVersion } from "./class-chat-version";

export type ChatMessage = { id: string; name: string; team: boolean; pinned: boolean; body: string; createdAt: string; mine: boolean; userId: string | null };

const classIdSchema = z.object({ classId: z.string().uuid(), since: z.string().max(400).optional() });

export const getClassChat = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => classIdSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { chatStanding } = await import("./class-chat.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const st = await chatStanding(context, data.classId);
    // Audit CC3: one cheap check; send nothing when the room hasn't changed since the caller's copy.
    const { data: v } = await supabaseAdmin.rpc("class_chat_version", { _slug: st.slug, _user: context.userId });
    const version = await chatVersion(String(v ?? ""), st.teamBadge);
    if (data.since && data.since === version) return { unchanged: true as const, version };
    // "X is typing…": others who pinged in the last 8 seconds (server-only table).
    const { data: tp } = await supabaseAdmin.from("class_chat_typing").select("user_id").eq("class_slug", st.slug)
      .neq("user_id", context.userId).gte("at", new Date(Date.now() - 8000).toISOString()).limit(5);
    const tIds = (tp ?? []).map((t) => t.user_id);
    let typing: string[] = [];
    if (tIds.length) {
      const [{ data: tpro }, { data: tadm }] = await Promise.all([
        supabaseAdmin.from("profiles").select("id, display_name").in("id", tIds),
        supabaseAdmin.from("class_chat_messages").select("user_id").eq("class_slug", st.slug).eq("is_admin", true).in("user_id", tIds).limit(5),
      ]);
      const team = new Set((tadm ?? []).map((r) => r.user_id));
      typing = (tpro ?? []).map((p) => chatDisplayName(p.display_name as string | null, team.has(p.id)));
    }
    const [{ data: rows }, { data: room }, { data: mute }, { data: pref }, { data: me }] = await Promise.all([
      supabaseAdmin.from("class_chat_messages").select("id, user_id, body, is_admin, pinned, created_at")
        .eq("class_slug", st.slug).is("deleted_at", null).order("created_at", { ascending: false }).limit(CHAT_PAGE),
      supabaseAdmin.from("class_chat_rooms").select("admins_only").eq("class_slug", st.slug).maybeSingle(),
      supabaseAdmin.from("class_chat_mutes").select("user_id").eq("class_slug", st.slug).eq("user_id", context.userId).maybeSingle(),
      supabaseAdmin.from("class_chat_prefs").select("announcements, team, students").eq("class_slug", st.slug).eq("user_id", context.userId).maybeSingle(),
      supabaseAdmin.from("profiles").select("telegram_verified, telegram_chat_id").eq("id", context.userId).maybeSingle(),
    ]);
    const list = (rows ?? []).reverse();
    const ids = [...new Set(list.map((r) => r.user_id))];
    const { data: profs } = ids.length ? await supabaseAdmin.from("profiles").select("id, display_name").in("id", ids) : { data: [] };
    const names = new Map((profs ?? []).map((p) => [p.id, p.display_name as string | null]));
    let mutedIds: string[] = [];
    let tgSkippedToday = 0;
    if (st.teamBadge) {
      const { data: m } = await supabaseAdmin.from("class_chat_mutes").select("user_id").eq("class_slug", st.slug);
      mutedIds = (m ?? []).map((x) => x.user_id);
      // Audit TG4: team sees today's skipped Telegram copies (all classes, UTC day).
      const { data: sk } = await supabaseAdmin.from("class_chat_tg_skips").select("skipped").eq("day", new Date().toISOString().slice(0, 10)).maybeSingle();
      tgSkippedToday = Number(sk?.skipped ?? 0);
    }
    const adminsOnly = !!room?.admins_only;
    const messages: ChatMessage[] = list.map((r) => ({
      id: r.id, body: r.body, pinned: r.pinned, createdAt: r.created_at, team: r.is_admin,
      name: chatDisplayName(names.get(r.user_id), r.is_admin),
      mine: r.user_id === context.userId,
      userId: st.teamBadge ? r.user_id : null,
    }));
    return {
      unchanged: false as const, version, typing,
      messages, adminsOnly, moderator: st.teamBadge, adminLocked: st.isAdmin && !st.teamBadge,
      muted: !!mute, mutedIds, tgSkippedToday,
      telegram: { connected: me?.telegram_verified === true && !!me?.telegram_chat_id, prefs: pref ?? DEFAULT_CHAT_PREFS },
      canPost: canPostChat({ access: true, teamBadge: st.teamBadge, muted: !!mute, adminsOnly }),
    };
  });

export const postClassChat = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ classId: z.string().uuid(), body: z.string().max(CHAT_MAX_LEN * 2) }).parse(d))
  .handler(async ({ data, context }) => {
    const body = cleanChatBody(data.body);
    if (!body) return { ok: false as const, error: `Messages need some text and can be up to ${CHAT_MAX_LEN} characters.` };
    const { chatStanding } = await import("./class-chat.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const st = await chatStanding(context, data.classId);
    const { data: res, error } = await supabaseAdmin.rpc("post_class_chat_message", { _user: context.userId, _slug: st.slug, _body: body, _is_admin: st.teamBadge });
    if (error) { console.error("class chat post failed", error.message); return { ok: false as const, error: "Couldn't send. Try again." }; }
    if (res !== "ok") return { ok: false as const, error: POST_REFUSALS[res as string] ?? "Couldn't send." };
    await supabaseAdmin.from("class_chat_typing").delete().eq("class_slug", st.slug).eq("user_id", context.userId);
    const { data: room } = await supabaseAdmin.from("class_chat_rooms").select("admins_only").eq("class_slug", st.slug).maybeSingle();
    const kind = chatKind(st.teamBadge, !!room?.admins_only);
    const { data: prof } = await supabaseAdmin.from("profiles").select("display_name").eq("id", context.userId).maybeSingle();
    if (kind === "announcement") {
      const { data: msg } = await supabaseAdmin.from("class_chat_messages").select("id").eq("user_id", context.userId).eq("class_slug", st.slug).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (msg) await supabaseAdmin.from("class_chat_messages").update({ announced: true }).eq("id", msg.id);
    }
    const { fanOutToTelegram } = await import("./class-chat.server");
    await fanOutToTelegram({ classId: data.classId, slug: st.slug, className: st.name, authorId: context.userId, authorName: chatDisplayName(prof?.display_name, st.teamBadge), team: st.teamBadge, body, kind });
    return { ok: true as const };
  });

export const pingClassChatTyping = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ classId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { chatStanding } = await import("./class-chat.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const st = await chatStanding(context, data.classId);
    // Audit CH1: the server keeps at most one ping per 3 s and prunes old rows.
    await supabaseAdmin.rpc("ping_class_chat_typing", { _slug: st.slug, _user: context.userId });
    return { ok: true };
  });

export const setClassChatPrefs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ classId: z.string().uuid(), announcements: z.boolean(), team: z.boolean(), students: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    const { chatStanding } = await import("./class-chat.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const st = await chatStanding(context, data.classId);
    const { error } = await supabaseAdmin.from("class_chat_prefs").upsert({ user_id: context.userId, class_slug: st.slug, announcements: data.announcements, team: data.team, students: data.students, updated_at: new Date().toISOString() });
    if (error) throw new Error("Couldn't save your Telegram choices.");
    return { ok: true };
  });

export const moderateClassChat = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({
    classId: z.string().uuid(),
    action: z.enum(["remove", "pin", "unpin", "mute", "unmute", "admins_only_on", "admins_only_off"]),
    messageId: z.string().uuid().optional(),
    userId: z.string().uuid().optional(),
    note: z.string().trim().max(200).optional(),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const { requireAdmin } = await import("./admin-guard");
    await requireAdmin(context);
    const { chatStanding, logChatEvent } = await import("./class-chat.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const st = await chatStanding(context, data.classId);
    const a = data.action;
    if (a === "remove" || a === "pin" || a === "unpin") {
      if (!data.messageId) throw new Error("Message required");
      const patch = a === "remove" ? { deleted_at: new Date().toISOString(), deleted_by: context.userId } : { pinned: a === "pin" };
      const { error } = await supabaseAdmin.from("class_chat_messages").update(patch).eq("id", data.messageId).eq("class_slug", st.slug).is("deleted_at", null);
      if (error) throw new Error("Couldn't update that message.");
      await logChatEvent(st.slug, context.userId, a, { message_id: data.messageId, ...(data.note ? { note: data.note } : {}) });
      if (a === "pin") {
        // A pinned team message goes out once as an announcement (announced is one-way).
        const { data: m } = await supabaseAdmin.from("class_chat_messages").update({ announced: true })
          .eq("id", data.messageId).eq("class_slug", st.slug).eq("is_admin", true).eq("announced", false).is("deleted_at", null).select("user_id, body").maybeSingle();
        if (m) {
          const { fanOutToTelegram } = await import("./class-chat.server");
          const { data: prof } = await supabaseAdmin.from("profiles").select("display_name").eq("id", m.user_id).maybeSingle();
          await fanOutToTelegram({ classId: data.classId, slug: st.slug, className: st.name, authorId: m.user_id, authorName: chatDisplayName(prof?.display_name, true), team: true, body: m.body, kind: "announcement" });
        }
      }
    } else if (a === "mute" || a === "unmute") {
      if (!data.userId) throw new Error("Member required");
      if (data.userId === context.userId) throw new Error("You can't mute yourself.");
      if (a === "mute") {
        // Audit CC2: only people with a confirmed seat in this class can be muted.
        const { data: seat } = await supabaseAdmin.from("ignite_registrations").select("user_id").eq("user_id", data.userId).eq("class_id", data.classId).eq("status", "confirmed").maybeSingle();
        if (!seat) throw new Error("That person isn't a student in this class.");
      }
      const q = a === "mute"
        ? supabaseAdmin.from("class_chat_mutes").upsert({ class_slug: st.slug, user_id: data.userId, muted_by: context.userId })
        : supabaseAdmin.from("class_chat_mutes").delete().eq("class_slug", st.slug).eq("user_id", data.userId);
      const { error } = await q;
      if (error) throw new Error("Couldn't change that.");
      await logChatEvent(st.slug, context.userId, a, { target_user: data.userId, ...(data.note ? { note: data.note } : {}) });
    } else {
      const { error } = await supabaseAdmin.from("class_chat_rooms").upsert({ class_slug: st.slug, admins_only: a === "admins_only_on", updated_by: context.userId, updated_at: new Date().toISOString() });
      if (error) throw new Error("Couldn't change the room setting.");
      await logChatEvent(st.slug, context.userId, a, data.note ? { note: data.note } : {});
    }
    return { ok: true };
  });
