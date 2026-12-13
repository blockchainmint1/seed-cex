/** Exact affected assets only: no wallet-wide or network-wide exclusion. */
export const TSD_USDC_ASSET = "ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48";
export type TsdHoldRoute = {
  id: string; direction: string; coin: string; coin_asset: string; stage: string;
  amount_in: number | string; shown_usdc: number | string; usdc_amount: number | string | null;
  tsd_txid: string | null; usdc_txid: string | null; swap_send_id: string | null;
  input_final_at: string | null; usdc_final_at: string | null; child_final_at: string | null;
  bridge_out_txid: string | null; fee_eth_hold: number | string; fee_txc_hold: number | string;
  /** Loaded from durable children, including crash-before-backlink cases. */
  child_has_artifacts?: boolean; child_outcome_final?: boolean;
  /** OP1: every durable child failed with no hash, evidence or live signer. */
  child_artifact_free_failed?: boolean;
  child_usdc_amount?: number;
};
export type TsdCoinHold = { asset: string; amount: number; role: "input" | "usdc" | "fee_eth" | "fee_txc" };
export function tsdCoinHolds(r: TsdHoldRoute): TsdCoinHold[] {
  if (["done", "refunded"].includes(r.stage) && (r.bridge_out_txid || r.child_final_at || r.child_outcome_final)) return [];
  const signed = Boolean(r.tsd_txid || r.usdc_txid || r.swap_send_id || r.child_has_artifacts);
  if (r.stage === "failed" && !signed) return [];
  if (r.stage === "failed" && r.child_final_at) return [];
  if (r.stage === "failed" && (r.usdc_final_at || (r.input_final_at && !r.bridge_out_txid && !r.usdc_txid && !r.swap_send_id))) return [];
  if (["failed", "kept_usdc"].includes(r.stage) && r.child_artifact_free_failed) return [];
  if (r.stage === "kept_usdc" && ((!r.swap_send_id && !r.child_has_artifacts) || r.child_final_at || r.child_outcome_final)) return [];
  const holds: TsdCoinHold[] = [];
  const add = (asset: string, amount: number, role: TsdCoinHold["role"]) => { if (amount > 0 && Number.isFinite(amount)) holds.push({ asset, amount, role }); };
  const buy = r.direction === "buy";
  // A bridge payout is also evidence its TSD input completed (historical rows included).
  if (!r.input_final_at && !(buy && r.bridge_out_txid && Number(r.usdc_amount) > 0)) {
    add(buy ? "TSD" : r.coin_asset, Number(r.amount_in), "input");
  }
  // Quoted future proceeds are not an encumbrance on pre-existing USDC.
  const usdc = Math.max(Number(r.usdc_amount ?? 0),r.child_usdc_amount ?? 0);
  if (buy ? r.coin !== "USDC" && !r.child_final_at && !r.child_outcome_final : !r.usdc_final_at) {
    // Direct USDC sells are already represented by their input hold.
    if (buy || r.coin !== "USDC" || r.input_final_at) add(TSD_USDC_ASSET, usdc, "usdc");
  }
  let ethHold = Number(r.fee_eth_hold);
  if (buy && (r.child_final_at || r.child_outcome_final)) ethHold = 0;
  if (!buy && r.usdc_final_at) ethHold = 0;
  // After the sell's input payment is final, only the 80k USDC-transfer phase remains.
  if (!buy && r.input_final_at && !r.usdc_final_at && r.coin_asset.startsWith("ETH.") && r.coin !== "USDC") {
    ethHold *= 80_000 / (r.coin_asset.includes("-") ? 440_000 : 200_000);
  }
  add("ETH.ETH", ethHold, "fee_eth");
  if (!r.input_final_at && !r.bridge_out_txid) add("TXC", Number(r.fee_txc_hold), "fee_txc");
  return holds;
}

export function tsdHeldForAsset(routes: TsdHoldRoute[], asset: string, exceptRouteId?: string) {
  const units = routes.filter(r => r.id !== exceptRouteId).flatMap(tsdCoinHolds)
    .filter(h => h.asset.toLowerCase() === asset.toLowerCase()).reduce((sum,h) => sum+decimalUnits(h.amount,true),0n);
  return Number(units)/1e18;
}

function decimalUnits(n: number, ceil = false) {
  const [mantissa="0",exponent="0"] = n.toString().toLowerCase().split("e");
  const [whole="0",fraction=""] = mantissa.split(".");
  const digits=BigInt(whole+fraction), power=18+Number(exponent)-fraction.length;
  if (power>=0) return digits*10n**BigInt(power);
  const divisor=10n**BigInt(-power);
  return digits/divisor+(ceil&&digits%divisor!==0n ? 1n : 0n);
}

export function tsdHeldSpendProblem(balance: number | null, held: number, amount: number) {
  if (!(held > 0)) return null;
  if (balance === null || !Number.isFinite(balance)) return "Could not check the coins promised to your TSD swap. Nothing was sent.";
  if (!Number.isFinite(amount) || balance<0 || amount<0) return "Could not check this promised-coin amount. Nothing was sent.";
  return decimalUnits(balance) < decimalUnits(held,true)+decimalUnits(amount,true) ? "These coins are promised to your TSD swap. Use only the remaining available amount, or stop the unsent swap first." : null;
}

export function tsdNetworkHoldProblem(routes: TsdHoldRoute[], asset: string, balances: Array<{network:string|null;balance:number}> | null, network:string, amount:number, exceptRouteId?:string) {
  return tsdHeldSpendProblem(balances?.find(b=>b.network===network)?.balance ?? null,tsdHeldForAsset(routes,asset,exceptRouteId),amount);
}

/** SH1: a network-agnostic EVM caller must not turn an unreadable balance into no hold. */
export function tsdUnknownNetworkHoldProblem(routes: TsdHoldRoute[], assets: Array<{asset:string;network:string}>, balances: Array<{network:string|null;balance:number}> | null, amount: number, exceptRouteId?: string) {
  const missingHeldBalance = assets.some(({asset,network}) => tsdHeldForAsset(routes,asset,exceptRouteId) > 0
    && !balances?.some(b => b.network === network));
  return missingHeldBalance ? tsdHeldSpendProblem(null,1,amount) : null;
}

export function tsdFinalPaymentFailure(success: boolean | null | undefined, confirmations: number | null | undefined) {
  return success === false && (confirmations ?? 0)>=1;
}

export function tsdEvmAsset(network: string, symbol: string, contract: string | null) {
  const chain = ({ ethereum: "ETH", base: "BASE", bsc: "BSC", avalanche: "AVAX", hyperevm: "HYPE", pulsechain: "PULSE" } as Record<string,string>)[network];
  return chain ? `${chain}.${symbol}${contract ? `-${contract}` : ""}` : null;
}