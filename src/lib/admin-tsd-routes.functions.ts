import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/admin-guard";

const FINAL = ["done", "failed", "kept_usdc", "cancelled", "refunded"];

/** Read-only: TSD swaps still open, for the owner's finish-or-close decision. */
export const getStuckTsdRoutes = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin.from("tsd_routes")
      .select("id,user_id,direction,coin,amount_in,amount_usd,usdc_amount,stage,error,tsd_txid,usdc_txid,approval_origin,created_at,updated_at")
      .not("stage", "in", `(${FINAL.join(",")})`).order("created_at", { ascending: true }).limit(100);
    if (error) throw new Error("Couldn't load the open TSD swaps. Try again.");
    const ids = [...new Set((data ?? []).map((r) => r.user_id))];
    const { data: profiles } = ids.length ? await supabaseAdmin.from("profiles").select("id,display_name").in("id", ids) : { data: [] };
    const names = new Map((profiles ?? []).map((p) => [p.id, p.display_name as string | null]));
    return (data ?? []).map((r) => ({
      id: r.id, member: names.get(r.user_id) ?? r.user_id.slice(0, 8), direction: r.direction as string, coin: String(r.coin ?? ""),
      amountIn: Number(r.amount_in), amountUsd: r.amount_usd == null ? null : Number(r.amount_usd), usdc: r.usdc_amount == null ? null : Number(r.usdc_amount),
      stage: r.stage as string, error: r.error as string | null, tsdSent: !!r.tsd_txid, usdcSent: !!r.usdc_txid,
      legacy: r.approval_origin === "legacy" || r.approval_origin == null, createdAt: r.created_at as string, updatedAt: r.updated_at as string,
    }));
  });
