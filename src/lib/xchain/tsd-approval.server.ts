import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { tsdApprovalMeta, tsdRevisionMeta } from "./tsd-approval";

/** A direct route gets its own request; compound and AI routes prove their existing consent in SQL. */
export async function requestTsdOwnerApproval(id: string, userId: string) {
  const { data: r, error } = await supabaseAdmin.from("tsd_routes").select("*").eq("id", id).eq("user_id", userId).single();
  if (error || !r || r.stage !== "reserved" || r.parent_id || r.ai_move_id || r.approval_origin !== "standalone") {
    throw new Error("This TSD route cannot request a standalone approval. Nothing was sent.");
  }
  const { requestSendApproval } = await import("@/lib/pocket-send/approvals.server");
  const buy = r.direction === "buy";
  const ap = await requestSendApproval({
    userId, linkId: r.link_id!, purpose: "swap_out", refId: r.id,
    leg: `tsd_route:${r.direction}`, asset: buy ? "TSD" : r.coin,
    amount: Number(r.amount_in), from: buy ? r.txc_address : r.coin_address,
    to: buy ? r.coin_address : r.txc_address,
    what: `Swap ${r.amount_in} ${buy ? "TSD" : r.coin} for about ${r.shown_out} ${buy ? r.coin : "TSD"} in your own pocket, via TSD Bridge${r.coin === "USDC" ? "" : " and THORChain / Maya"}. One approval covers this route only. Bridge fee at most ${r.bridge_fee_bps / 100}%; price tolerance 2%.`,
    meta: tsdApprovalMeta({
      direction: r.direction, coin: r.coin, coin_asset: r.coin_asset, amount_in: Number(r.amount_in),
      shown_usdc: Number(r.shown_usdc), shown_out: Number(r.shown_out), bridge_fee_bps: r.bridge_fee_bps,
      txc_address: r.txc_address, evm_address: r.evm_address, coin_address: r.coin_address,
    }),
    replaceExisting: false,
  });
  const { data: linked, error: linkError } = await supabaseAdmin.from("tsd_routes").update({ approval_id: ap.id })
    .eq("id", id).eq("user_id", userId).eq("stage", "reserved").is("approval_id", null).select("id");
  if (linkError) throw new Error("Could not attach the TSD approval. Nothing was sent.");
  if (!linked?.length && r.approval_id !== ap.id) {
    const { data: current, error: readError } = await supabaseAdmin.from("tsd_routes").select("approval_id").eq("id", id).eq("user_id", userId).single();
    if (readError || current?.approval_id !== ap.id) throw new Error("Could not verify the TSD approval. Nothing was sent.");
  }
  return ap;
}

/** A price change gets its own owner decision; the original route terms stay immutable. */
export async function requestTsdRevisionApproval(id: string, userId: string) {
  const { data: r, error } = await supabaseAdmin.from("tsd_routes").select("*").eq("id", id).eq("user_id", userId).single();
  const fresh = Number(r?.fresh_out);
  if (error || !r || r.stage !== "needs_ok" || !r.authorized_at || !(fresh > 0) || r.resume_stage !== "swapping" || r.approval_origin === "legacy") {
    throw new Error("This stopped swap cannot request a revised-price approval. Nothing more was sent.");
  }
  if (r.revision_authorized_at) throw new Error("This revised price was already approved.");
  const buy = r.direction === "buy";
  const original = {
    direction: r.direction, coin: r.coin, coin_asset: r.coin_asset, amount_in: Number(r.amount_in),
    shown_usdc: Number(r.shown_usdc), shown_out: Number(r.shown_out), bridge_fee_bps: r.bridge_fee_bps,
    txc_address: r.txc_address, evm_address: r.evm_address, coin_address: r.coin_address,
  };
  const { requestSendApproval } = await import("@/lib/pocket-send/approvals.server");
  const ap = await requestSendApproval({
    userId, linkId: r.link_id!, purpose: "swap_out", refId: r.id, leg: "tsd_route:revision",
    asset: buy ? "USDC" : r.coin, amount: buy ? Number(r.usdc_amount) : Number(r.amount_in),
    from: buy ? r.evm_address : r.coin_address, to: buy ? r.coin_address : r.evm_address,
    what: buy
      ? `Continue this stopped swap: use ${r.usdc_amount} USDC already in your pocket for about ${fresh} ${r.coin}. This replaces only the price you were shown; it does not repeat the TSD payment.`
      : `Continue this stopped swap: sell ${r.amount_in} ${r.coin} for about ${fresh} USDC, then convert that USDC to TSD in your own pocket. This new price needs your approval.`,
    meta: tsdRevisionMeta({ id: r.id, approved_fresh_out: fresh, original }),
    replaceExisting: false,
  });
  const { data: linked, error: linkError } = await supabaseAdmin.from("tsd_routes")
    .update({ revision_approval_id: ap.id, approved_fresh_out: fresh, error: "Waiting for your approval of the revised price. Nothing more will be sent before it." })
    .eq("id", id).eq("user_id", userId).eq("stage", "needs_ok").is("revision_approval_id", null).is("approved_fresh_out", null).select("id");
  if (linkError) throw new Error("Could not attach the revised-price approval. Nothing more was sent.");
  if (!linked?.length) {
    const { data: current, error: readError } = await supabaseAdmin.from("tsd_routes").select("revision_approval_id, approved_fresh_out").eq("id", id).eq("user_id", userId).single();
    if (readError || current?.revision_approval_id !== ap.id || Number(current.approved_fresh_out) !== fresh) {
      throw new Error("Could not verify the revised-price approval. Nothing more was sent.");
    }
  }
  return ap;
}

/** One transaction consumes the matching approval and authorizes this route, or does neither. */
export async function authorizeTsdRoute(id: string, userId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.rpc("authorize_tsd_route", { _id: id, _user_id: userId });
  if (error) throw new Error("Could not verify the TSD owner approval. Nothing more was sent.");
  return data === true;
}

export async function requireTsdRouteAuthorization(id: string, userId: string) {
  const { data, error } = await supabaseAdmin.rpc("tsd_route_payment_allowed", { _id: id, _user_id: userId });
  if (error || data !== true) throw new Error("This TSD route needs matching live owner approval before another payment. Nothing more was sent.");
}

/** Monitoring may continue after AI is switched off; only a new payment needs live execution consent. */
export async function tsdRoutePaymentAllowed(id: string, userId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.rpc("tsd_route_payment_allowed", { _id: id, _user_id: userId });
  if (error) throw new Error("Could not verify live payment consent. Nothing more was sent.");
  return data === true;
}

/** Callback/PIN/expiry all converge here; the minute job repairs an interrupted callback. */
export async function continueTsdApproval(id: string, userId: string) {
  const { advanceRoute } = await import("./tsd-route.server");
  const { data: r, error } = await supabaseAdmin.from("tsd_routes").select("id").eq("id", id).eq("user_id", userId).single();
  if (error || !r) throw new Error("TSD route not found.");
  await advanceRoute(id);
}