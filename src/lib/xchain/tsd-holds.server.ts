import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { capacityHeldForAsset, type CapacityOwner } from "@/lib/capacity";
import { loadAssetCapacityHolds } from "@/lib/capacity.server";
import { tsdCapacityExpectations, type TsdCapacityRoute } from "./tsd-capacity";
import { allChildrenArtifactFreeFailed } from "./tsd-recovery";
import { tsdHeldForAsset, tsdHeldSpendProblem, type TsdHoldRoute } from "./tsd-holds";

const ROUTE_COLUMNS = "id,user_id,direction,coin,coin_asset,stage,amount_in,shown_usdc,usdc_amount,tsd_txid,usdc_txid,swap_send_id,input_final_at,usdc_final_at,child_final_at,bridge_out_txid,fee_eth_hold,fee_txc_hold";
type RouteWithUser = TsdHoldRoute & { user_id: string };

async function attachChildren<T extends RouteWithUser>(data: T[]): Promise<T[]> {
  if (!data.length) return [];
  const { data: children, error: childError } = await supabaseAdmin.from("swap_sends")
    .select("id,parent_id,txid,approve_txid,reset_txid,out_txid,status,signing_until,from_asset,amount_in").eq("user_id", data[0]!.user_id)
    .in("parent_id", data.map((r) => r.id)).limit(1001);
  if (childError || !children || children.length > 1000) throw new Error("Could not check earlier TSD child payments. No promised coins were released.");
  const childIds = (children ?? []).map((child) => child.id);
  const { data: evidence, error: evidenceError } = childIds.length
    ? await supabaseAdmin.from("swap_payment_evidence").select("swap_id").in("swap_id", childIds).limit(1001)
    : { data: [], error: null };
  if (evidenceError || !evidence || evidence.length > 1000) throw new Error("Could not check TSD child payment evidence. No promised coins were released.");
  const evidenceCounts = new Map<string, number>(childIds.map((id) => [id, 0] as const));
  for (const row of evidence ?? []) evidenceCounts.set(row.swap_id, (evidenceCounts.get(row.swap_id) ?? 0) + 1);
  return data.map((r) => {
    const own = (children ?? []).filter((c) => c.parent_id === r.id);
    return {
      ...r,
      child_usdc_amount: own.filter((c) => c.from_asset.toLowerCase() === "eth.usdc-0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" && Boolean(c.txid || c.approve_txid || c.reset_txid)).reduce((s, c) => s + Number(c.amount_in), 0),
      child_has_artifacts: own.some((c) => Boolean(c.txid || c.approve_txid || c.reset_txid)),
      child_outcome_final: own.length > 0 && own.every((c) => Boolean(c.out_txid) && ["done", "refunded"].includes(c.status)),
      child_artifact_free_failed: allChildrenArtifactFreeFailed(own, evidenceCounts),
    };
  });
}

/** Legacy projection retained only for pre-ledger routes. New routes use the durable ledger. */
export async function loadTsdCoinHolds(userId: string) {
  const { data, error } = await supabaseAdmin.from("tsd_routes")
    .select(ROUTE_COLUMNS)
    .eq("user_id", userId).neq("approval_origin", "legacy")
    .or("stage.not.in.(done,refunded),and(stage.in.(done,refunded),bridge_out_txid.is.null,child_final_at.is.null)").limit(101);
  if (error) throw new Error("Could not check the coins promised to your TSD swaps. Nothing was sent.");
  if ((data?.length ?? 0) > 100) throw new Error("Too many unresolved TSD swaps to verify safely. The team must reconcile them first.");
  if (!data?.length) return [];
  const { data: covered, error: coveredError } = await supabaseAdmin.from("asset_capacity_holds")
    .select("owner_id").eq("user_id", userId).eq("owner_kind", "tsd_route").is("released_at", null).in("owner_id", data.map((r) => r.id));
  if (coveredError) throw new Error("Could not reconcile TSD coin reservations. Nothing was sent.");
  const coveredIds = new Set((covered ?? []).map((r) => r.owner_id));
  return attachChildren(data.filter((r) => !coveredIds.has(r.id)) as RouteWithUser[]);
}

async function loadRouteForCapacity(routeId: string): Promise<TsdCapacityRoute & { user_id: string; approval_origin: string }> {
  const { data, error } = await supabaseAdmin.from("tsd_routes").select(`${ROUTE_COLUMNS},txc_address,evm_address,coin_address,approval_origin`).eq("id", routeId).single();
  if (error || !data) throw new Error("Could not reconcile this TSD swap's coin reservations.");
  const rows = await attachChildren([data as TsdCapacityRoute & { user_id: string; approval_origin: string }]);
  return rows[0]!;
}

/** Shrink/release claims after durable finality. Missing or larger claims fail closed. */
export async function reconcileTsdRouteCapacity(routeId: string) {
  const route = await loadRouteForCapacity(routeId);
  if (route.approval_origin === "legacy") return;
  const expected: Array<{ phase: string; asset: string; source_address: string; amount: number }> = tsdCapacityExpectations(route);
  if (route.child_has_artifacts && !route.child_outcome_final) {
    const existing = await loadAssetCapacityHolds(route.user_id);
    for (const hold of existing.filter(h => h.owner_kind === "tsd_route" && h.owner_id === routeId && h.phase.startsWith("fee_child_"))) {
      expected.push({ phase: hold.phase, asset: hold.asset, source_address: hold.source_address, amount: Number(hold.amount) });
    }
  }
  const { error } = await supabaseAdmin.rpc("reconcile_tsd_route_capacity", {
    _route_id: routeId, _expected: expected.map((h) => ({ ...h, amount: h.amount.toString() })),
  });
  if (error) throw new Error(`Could not reconcile the TSD swap's reserved coins: ${error.message}`);
}

export async function assertTsdCoinAvailable(
  userId: string,
  asset: string,
  balance: number | null,
  amount: number,
  exceptRouteId?: string,
  exceptOwner?: CapacityOwner,
) {
  const legacyHeld = tsdHeldForAsset(await loadTsdCoinHolds(userId), asset, exceptRouteId);
  const reservedHeld = capacityHeldForAsset(await loadAssetCapacityHolds(userId), asset, { exceptRouteId, exceptOwner });
  const problem = tsdHeldSpendProblem(balance, legacyHeld + reservedHeld, amount);
  if (problem) throw new Error(problem);
}

/** Trusted stored link, not a browser-supplied owner id. */
export async function assertTsdLinkSpend(linkId: string, asset: string, balance: number | null, amount: number, exceptRouteId?: string, exceptOwner?: CapacityOwner) {
  const { data, error } = await supabaseAdmin.from("hme_links").select("user_id").eq("id", linkId).single();
  if (error || !data) throw new Error("Could not check your linked pocket's promised coins. Nothing was sent.");
  await assertTsdCoinAvailable(data.user_id, asset, balance, amount, exceptRouteId, exceptOwner);
}
