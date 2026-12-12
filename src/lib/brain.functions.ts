import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { setResponseHeader } from "@tanstack/react-start/server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "./admin-guard";
import { brainUpload } from "./brain";
const idSchema = z.object({ id: z.string().uuid() });
export const fileBrainConversation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => brainUpload.parse(d))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    setResponseHeader("Cache-Control", "no-store");
    const { fileConversation } = await import("./brain.server");
    return fileConversation(data, context.userId);
  });
export const searchBrainConversations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        q: z.string().max(300),
        meaning: z.boolean(),
        page: z.number().int().min(0).max(500),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    setResponseHeader("Cache-Control", "no-store");
    const { searchConversations } = await import("./brain.server");
    return searchConversations(data.q, data.meaning, data.page);
  });
export const getBrainConversation = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => idSchema.parse(d))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    setResponseHeader("Cache-Control", "no-store");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [row, items] = await Promise.all([
      supabaseAdmin
        .from("brain_conversations")
        .select(
          "id,title,filename,created_at,meeting_date,participants,summary,status,error_note,indexed_at",
        )
        .eq("id", data.id)
        .single(),
      supabaseAdmin
        .from("brain_items")
        .select(
          "id,kind,title,detail,owner,priority,evidence,source_ref,status,note,archived_at,plan_requested_at,plan_included_at",
        )
        .eq("conversation_id", data.id)
        .order("id")
        .limit(60),
    ]);
    if (row.error || items.error) throw new Error("Conversation unavailable.");
    return { conversation: row.data, items: items.data ?? [] };
  });
export const readBrainOriginal = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => idSchema.parse(d))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    setResponseHeader("Cache-Control", "no-store");
    const { originalConversation } = await import("./brain.server");
    return { text: await originalConversation(data.id) };
  });
export const reviewBrainItem = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        id: z.string().uuid(),
        status: z.enum(["suggested", "accepted", "done", "dismissed"]),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    setResponseHeader("Cache-Control", "no-store");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const result = await supabaseAdmin.rpc("brain_review_item", {
      _id: data.id,
      _actor: context.userId,
      _status: data.status,
    });
    if (result.error) throw new Error("Could not save the review.");
    return { ok: true };
  });

export const actOnBrainItem = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        id: z.string().uuid(),
        action: z.enum(["note", "archive", "unarchive", "to_plan", "off_plan"]),
        note: z.string().max(2000).default(""),
      })
      .parse(d),
  )
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    setResponseHeader("Cache-Control", "no-store");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const result = await supabaseAdmin.rpc("brain_item_action", {
      _id: data.id,
      _actor: context.userId,
      _action: data.action,
      _note: data.note.trim(),
    });
    if (result.error) throw new Error("Could not save that change.");
    return { ok: true };
  });
export const getBrainPlanQueue = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    setResponseHeader("Cache-Control", "no-store");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const r = await supabaseAdmin
      .from("brain_items")
      .select(
        "id,kind,title,note,plan_requested_at,plan_included_at,conversation_id,brain_conversations(title)",
      )
      .not("plan_requested_at", "is", null)
      .order("plan_requested_at", { ascending: false })
      .limit(100);
    if (r.error) throw new Error("Plan list unavailable.");
    return (r.data ?? []).map((i) => ({
      id: i.id,
      kind: i.kind,
      title: i.title,
      note: i.note,
      requestedAt: i.plan_requested_at,
      includedAt: i.plan_included_at,
      conversationId: i.conversation_id,
      conversationTitle: (i.brain_conversations as { title: string } | null)?.title ?? "",
    }));
  });
