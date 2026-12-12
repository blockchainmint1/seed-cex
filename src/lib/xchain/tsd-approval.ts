/** Immutable terms shown to the owner and checked again by the database. */
export type TsdApprovalTerms = {
  direction: string;
  coin: string;
  coin_asset: string;
  amount_in: number;
  shown_usdc: number;
  shown_out: number;
  bridge_fee_bps: number;
  txc_address: string;
  evm_address: string;
  coin_address: string;
};

export function tsdApprovalMeta(r: TsdApprovalTerms) {
  return { route_kind: "tsd_route", ...r };
}

/** Record an observed payout without allowing an unapproved historical route's next payment. */
export function observedTsdNextStage(authorizedAt: string | null, next: "swapping" | "minting") {
  return authorizedAt ? next : "needs_ok";
}

/** An already-recorded payment can be monitored without authorizing any new payment. */
export function tsdStepNeedsAuthorization(r: {
  direction: string;
  stage: string;
  tsd_txid: string | null;
  usdc_txid: string | null;
}) {
  if (r.stage === "reserved" || r.stage === "swapping" || r.stage === "gas_pending") return true;
  if (r.stage === "sending_tsd") return !r.tsd_txid;
  if (r.stage === "minting") return !r.usdc_txid;
  return false;
}