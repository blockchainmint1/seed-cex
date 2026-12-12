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

export type TsdRevisionTerms = {
  id: string;
  approved_fresh_out: number;
  original: TsdApprovalTerms;
};

/** A changed price is a new consent record; it never rewrites the original approval. */
export function tsdRevisionMeta(r: TsdRevisionTerms) {
  return {
    route_kind: "tsd_route_revision",
    route_id: r.id,
    revision: 1,
    fresh_out: r.approved_fresh_out,
    revision_target: "swapping",
    original: tsdApprovalMeta(r.original),
  };
}

/** Output reference for the next child leg, using the revised price only after its approval. */
export function approvedTsdLegOutput(r: {
  direction: string;
  amount_in: number | string;
  shown_usdc: number | string;
  shown_out: number | string;
  approved_fresh_out: number | string | null;
}, actualIn: number) {
  if (r.approved_fresh_out != null) return Number(r.approved_fresh_out);
  return r.direction === "buy"
    ? (Number(r.shown_out) * actualIn) / Number(r.shown_usdc)
    : Number(r.shown_usdc);
}

/** Record an observed payout without allowing an unapproved historical route's next payment. */
export function observedTsdNextStage(authorizedAt: string | null, next: "swapping" | "minting") {
  return authorizedAt ? next : "needs_ok";
}

/** Historical or already-revised routes cannot request another price approval. */
export function canReviseTsdRoute(r: { approval_origin: string; authorized_at: string | null; fresh_out: number | string | null; revision_approval_id: string | null }) {
  return r.approval_origin !== "legacy" && r.authorized_at !== null && Number(r.fresh_out) > 0 && r.revision_approval_id === null;
}

/** An already-recorded payment can be monitored without authorizing any new payment. */
export function tsdStepNeedsAuthorization(r: {
  direction: string;
  stage: string;
  tsd_txid: string | null;
  usdc_txid: string | null;
  gas_txid?: string | null;
}) {
  if (r.stage === "reserved" || r.stage === "swapping") return true;
  if (r.stage === "gas_pending") return !r.gas_txid;
  if (r.stage === "sending_tsd") return !r.tsd_txid;
  if (r.stage === "minting") return !r.usdc_txid;
  return false;
}