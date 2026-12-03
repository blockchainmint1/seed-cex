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
  return { slug: cls.slug as string, isAdmin, teamBadge };
}

export async function logChatEvent(slug: string, actor: string, action: string, extra: { message_id?: string; target_user?: string }) {
  await supabaseAdmin.from("class_chat_events").insert({ class_slug: slug, actor_id: actor, action, ...extra });
}
