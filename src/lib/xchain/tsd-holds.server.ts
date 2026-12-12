import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { tsdHeldForAsset, tsdHeldSpendProblem } from "./tsd-holds";

export async function loadTsdCoinHolds(userId: string) {
  const { data, error } = await supabaseAdmin.from("tsd_routes")
    .select("id,direction,coin,coin_asset,stage,amount_in,shown_usdc,usdc_amount,tsd_txid,usdc_txid,swap_send_id,input_final_at,usdc_final_at,child_final_at,bridge_out_txid,fee_eth_hold,fee_txc_hold")
    .eq("user_id", userId).neq("approval_origin", "legacy")
    .or("stage.not.in.(done,refunded),and(stage.in.(done,refunded),bridge_out_txid.is.null,child_final_at.is.null)").limit(101);
  if (error) throw new Error("Could not check the coins promised to your TSD swaps. Nothing was sent.");
  if ((data?.length ?? 0) > 100) throw new Error("Too many unresolved TSD swaps to verify safely. The team must reconcile them first.");
  if (!data?.length) return [];
  const { data: children, error: childError } = await supabaseAdmin.from("swap_sends")
    .select("parent_id,txid,approve_txid,reset_txid,out_txid,status,from_asset,amount_in").eq("user_id",userId)
    .in("parent_id",data.map(r=>r.id)).limit(1001);
  if (childError || (children?.length ?? 0)>1000) throw new Error("Could not check earlier TSD child payments. No promised coins were released.");
  return data.map(r => {
    const own = (children ?? []).filter(c=>c.parent_id===r.id);
    return {...r,child_usdc_amount:own.filter(c=>c.from_asset.toLowerCase()==="eth.usdc-0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" && Boolean(c.txid||c.approve_txid||c.reset_txid)).reduce((s,c)=>s+Number(c.amount_in),0),child_has_artifacts:own.some(c=>Boolean(c.txid||c.approve_txid||c.reset_txid)),
      child_outcome_final:own.length>0 && own.every(c=>Boolean(c.out_txid)&&["done","refunded"].includes(c.status))};
  });
}

export async function assertTsdCoinAvailable(userId: string, asset: string, balance: number | null, amount: number, exceptRouteId?: string) {
  const held = tsdHeldForAsset(await loadTsdCoinHolds(userId),asset,exceptRouteId);
  const problem = tsdHeldSpendProblem(balance,held,amount);
  if (problem) throw new Error(problem);
}

/** Trusted stored link, not a browser-supplied owner id. */
export async function assertTsdLinkSpend(linkId: string, asset: string, balance: number | null, amount: number, exceptRouteId?: string) {
  const { data, error } = await supabaseAdmin.from("hme_links").select("user_id").eq("id",linkId).single();
  if (error || !data) throw new Error("Could not check your linked pocket's promised coins. Nothing was sent.");
  await assertTsdCoinAvailable(data.user_id,asset,balance,amount,exceptRouteId);
}