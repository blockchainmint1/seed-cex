import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { CHAT_MAX_LEN, CHAT_PAGE, POST_REFUSALS, canPostChat, cleanChatBody } from "./class-chat-rules";

export type ChatMessage = { id: string; name: string; team: boolean; pinned: boolean; body: string; createdAt: string; mine: boolean; userId: string | null };

const classIdSchema = z.object({ classId: z.string().uuid() });

export const getClassChat = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => classIdSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { chatStanding } = await import("./class-chat.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const st = await chatStanding(context, data.classId);
    const [{ data: rows }, { data: room }, { data: mute }] = await Promise.all([
      supabaseAdmin.from("class_chat_messages").select("id, user_id, body, is_admin, pinned, created_at")
        .eq("class_slug", st.slug).is("deleted_at", null).order("created_at", { ascending: false }).limit(CHAT_PAGE),
      supabaseAdmin.from("class_chat_rooms").select("admins_only").eq("class_slug", st.slug).maybeSingle(),
      supabaseAdmin.from("class_chat_mutes").select("user_id").eq("class_slug", st.slug).eq("user_id", context.userId).maybeSingle(),
    ]);
    const list = (rows ?? []).reverse();
    const ids = [...new Set(list.map((r) => r.user_id))];
    const { data: profs } = ids.length ? await supabaseAdmin.from("profiles").select("id, display_name").in("id", ids) : { data: [] };
    const names = new Map((profs ?? []).map((p) => [p.id, p.display_name as string | null]));
    let mutedIds: string[] = [];
    if (st.teamBadge) {
      const { data: m } = await supabaseAdmin.from("class_chat_mutes").select("user_id").eq("class_slug", st.slug);
      mutedIds = (m ?? []).map((x) => x.user_id);
    }
    const adminsOnly = !!room?.admins_only;
    const messages: ChatMessage[] = list.map((r) => ({
      id: r.id, body: r.body, pinned: r.pinned, createdAt: r.created_at, team: r.is_admin,
      name: r.is_admin ? `${names.get(r.user_id) || "Seeds"}` : names.get(r.user_id) || "Student",
      mine: r.user_id === context.userId,
      userId: st.teamBadge ? r.user_id : null,
    }));
    return {
      messages, adminsOnly, moderator: st.teamBadge, adminLocked: st.isAdmin && !st.teamBadge,
      muted: !!mute, mutedIds,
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
    return { ok: true as const };
  });

export const moderateClassChat = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({
    classId: z.string().uuid(),
    action: z.enum(["remove", "pin", "unpin", "mute", "unmute", "admins_only_on", "admins_only_off"]),
    messageId: z.string().uuid().optional(),
    userId: z.string().uuid().optional(),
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
      await logChatEvent(st.slug, context.userId, a, { message_id: data.messageId });
    } else if (a === "mute" || a === "unmute") {
      if (!data.userId) throw new Error("Member required");
      if (data.userId === context.userId) throw new Error("You can't mute yourself.");
      const q = a === "mute"
        ? supabaseAdmin.from("class_chat_mutes").upsert({ class_slug: st.slug, user_id: data.userId, muted_by: context.userId })
        : supabaseAdmin.from("class_chat_mutes").delete().eq("class_slug", st.slug).eq("user_id", data.userId);
      const { error } = await q;
      if (error) throw new Error("Couldn't change that.");
      await logChatEvent(st.slug, context.userId, a, { target_user: data.userId });
    } else {
      const { error } = await supabaseAdmin.from("class_chat_rooms").upsert({ class_slug: st.slug, admins_only: a === "admins_only_on", updated_by: context.userId, updated_at: new Date().toISOString() });
      if (error) throw new Error("Couldn't change the room setting.");
      await logChatEvent(st.slug, context.userId, a, {});
    }
    return { ok: true };
  });
