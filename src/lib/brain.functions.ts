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
        .select("id,kind,title,detail,owner,priority,evidence,source_ref,status")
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
