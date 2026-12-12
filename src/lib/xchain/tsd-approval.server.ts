import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { tsdApprovalMeta } from "./tsd-approval";

/** Stage-one TP1 repair. Compound starters remain refused until their ancestry is implemented and audited. */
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

/** One transaction consumes the matching approval and authorizes this route, or does neither. */
export async function authorizeTsdRoute(id: string, userId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.rpc("authorize_tsd_route", { _id: id, _user_id: userId });
  if (error) throw new Error("Could not verify the TSD owner approval. Nothing more was sent.");
  return data === true;
}

export async function requireTsdRouteAuthorization(id: string, userId: string) {
  const { data, error } = await supabaseAdmin.rpc("tsd_route_authorized", { _id: id, _user_id: userId });
  if (error || data !== true) throw new Error("This TSD route needs matching owner approval before another payment. Nothing more was sent.");
}

/** Callback/PIN/expiry all converge here; the minute job repairs an interrupted callback. */
export async function continueTsdApproval(id: string, userId: string) {
  const { advanceRoute } = await import("./tsd-route.server");
  const { data: r, error } = await supabaseAdmin.from("tsd_routes").select("id").eq("id", id).eq("user_id", userId).single();
  if (error || !r) throw new Error("TSD route not found.");
  await advanceRoute(id);
}