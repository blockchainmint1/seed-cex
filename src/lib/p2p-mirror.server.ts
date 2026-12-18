/** Server orchestration for a mirrored P2P sale. Opening/execution stays gated in p2p-mirror.ts. */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import { mirrorApprovalProblem, mirrorBridgePayoutUnits, mirrorPayoutProblem, mirrorRetryCeiling, mirrorRetryProblem, mirrorTsdInput, mirrorWaitError, P2P_MIRROR_OPEN, P2P_MIRROR_PAUSED } from "./p2p-mirror";
import { mirrorReserveAmount } from "./p2p-mirror";
import { BRIDGE_USDC_CONTRACT } from "./xchain/tsd-route";

type Trade = Database["public"]["Tables"]["p2p_trades"]["Row"];
type Route = Database["public"]["Tables"]["tsd_routes"]["Row"];
type Approval = Database["public"]["Tables"]["send_approvals"]["Row"];

const USDC_ASSET = "ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48";
const live = ["open", "paid", "disputed"] as const;
const message = (tradeId: string, body: string) => supabaseAdmin.from("p2p_messages").insert({ trade_id: tradeId, sender_id: null, body });
const clean = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^.*?ERROR:\s*/i, "").trim();

async function alert(userId: string, tradeId: string, text: string) {
  const { notifyUser } = await import("@/lib/telegram.server");
  await notifyUser(userId, "notify_p2p", text).catch(() => undefined);
}

async function tradeAndApproval(tradeId: string, approvalId: string) {
  const [{ data: trade, error: te }, { data: approval, error: ae }] = await Promise.all([
    supabaseAdmin.from("p2p_trades").select("*").eq("id", tradeId).maybeSingle(),
    supabaseAdmin.from("send_approvals").select("*").eq("id", approvalId).eq("purpose", "p2p_release").eq("ref_id", tradeId).maybeSingle(),
  ]);
  if (te || ae || !trade || !approval || trade.asset !== "USDC" || trade.reserve_asset !== "TSD") {
    throw new Error("The mirrored trade or its approval could not be verified. Nothing was sent.");
  }
  return { trade, approval };
}

/** Claim once, then create or resume exactly one conversion. Safe after any callback or restart. */
export async function continueP2pMirrorRelease(tradeId: string, approvalId: string): Promise<string | null> {
  let { trade, approval } = await tradeAndApproval(tradeId, approvalId);
  if (!live.includes(trade.status as (typeof live)[number])) return trade.release_txid;
  if (approval.status === "approved") {
    const { data: claimed, error } = await supabaseAdmin.rpc("claim_p2p_release", { _approval: approval.id });
    if (error || !claimed) throw new Error(clean(error?.message ?? "This mirrored release was already claimed"));
    approval = claimed;
  }
  if (approval.status !== "used") return null;
  const txc = approval.meta && typeof approval.meta === "object" ? (approval.meta as Record<string, unknown>)["txc_address"] : null;
  const problem = mirrorApprovalProblem({
    meta: approval.meta, reserveAmount: Number(trade.reserve_amount), txcAddress: typeof txc === "string" ? txc : "", evmAddress: approval.from_address,
  });
  if (problem) throw new Error(problem);

  let routeId = trade.conversion_route_id;
  if (!routeId) {
    if (!P2P_MIRROR_OPEN) throw new Error(P2P_MIRROR_PAUSED);
    routeId = await createMirrorRoute(trade, approval);
  }
  const { advanceRoute } = await import("./xchain/tsd-route.server");
  await advanceRoute(routeId);
  const { data: route, error } = await supabaseAdmin.from("tsd_routes").select("usdc_txid").eq("id", routeId).single();
  if (error) throw new Error("The mirrored conversion could not be read after its step. No replacement was sent.");
  return route.usdc_txid;
}

/** Fresh server quote, exact output and maximum TSD input. No ordinary per-swap/daily cap is consulted. */
async function createMirrorRoute(trade: Trade, approval: Approval, retry?: { adminId: string; refundTxid: string; refundAmount: number; ceiling: number }): Promise<string> {
  const { bridgeSettings, tsdBridgeConfigured } = await import("./xchain/tsd-bridge.server");
  if (!tsdBridgeConfigured()) throw new Error("TSD Bridge isn't connected. The buyer keeps waiting for USDC.");
  const settings = await bridgeSettings();
  if (!settings.live) throw new Error("TSD Bridge is paused. The buyer keeps waiting for USDC.");
  const buyerUsdc = Number(trade.crypto_amount);
  const amountIn = mirrorTsdInput(buyerUsdc, settings.redeemFeeBps);
  if (!(amountIn > 0) || amountIn > Number(trade.reserve_amount) + 1e-8) {
    throw new Error(`The bridge fee now needs more than the approved ${Number(trade.reserve_amount).toFixed(2)} TSD maximum. Nothing was sent; the trade stays reserved.`);
  }
  // Audit MR5: a refund that came back short lowers what a restart may send.
  if (retry && amountIn > retry.ceiling + 1e-8) {
    throw new Error(`TSD Bridge returned less than it took, so a fresh conversion would take the seller over the ${Number(trade.reserve_amount).toFixed(2)} TSD they approved (${retry.ceiling.toFixed(2)} TSD is left). Nothing was restarted; the trade stays reserved.`);
  }
  if (amountIn < settings.minAmount) throw new Error(`TSD Bridge needs at least ${settings.minAmount} TSD. This sale stays waiting.`);
  if (settings.maxAmount > 0 && amountIn > settings.maxAmount) throw new Error(`TSD Bridge accepts at most ${settings.maxAmount} TSD in one conversion. This sale stays waiting.`);

  const { quoteTsdRoute } = await import("./xchain/tsd-route.server");
  const q = await quoteTsdRoute("buy", (await import("./xchain/assets")).swapCoin("USDC")!, amountIn.toFixed(2));
  if (!q.ok || q.out + 1e-6 < buyerUsdc || q.bridgeFeeBps !== settings.redeemFeeBps) {
    throw new Error(q.error ?? "The fresh bridge quote no longer covers the buyer's exact USDC amount. Nothing was sent.");
  }
  const { loadLink } = await import("./xchain/send.server");
  const link = await loadLink(trade.seller_id);
  const txc = typeof approval.meta === "object" && approval.meta ? String((approval.meta as Record<string, unknown>)["txc_address"] ?? "") : "";
  if (!link || link.id !== approval.link_id || !link.hasKey || link.mode !== "access" || link.addresses.TXC !== txc || link.addresses.EVM?.toLowerCase() !== approval.from_address.toLowerCase()) {
    throw new Error("The seller's verified wallet link changed. Nothing was sent; the trade stays reserved.");
  }

  // The final USDC transfer needs Ethereum gas even before the seller holds USDC.
  const { pocketFeeProblem, pocketLegBalance } = await import("@/lib/pocket-send/pocket.server");
  const feeBalance = await pocketLegBalance(approval.from_address, "usdc", 0);
  const feeProblem = await pocketFeeProblem("usdc", approval.from_address, trade.buyer_address, buyerUsdc, feeBalance);
  if (feeProblem) throw new Error(feeProblem);

  const { withPocketSpendLock } = await import("@/lib/set-asides.server");
  return withPocketSpendLock(trade.seller_id, async () => {
    const { freeTsdFor } = await import("./xchain/tsd-route.server");
    const free = await freeTsdFor(trade.seller_id, txc, undefined, trade.id);
    if (free === null || free + 1e-8 < amountIn) throw new Error("The seller's free TSD no longer covers this approved conversion. Nothing was sent; the trade stays reserved.");
    const { MAX_SEND_FEE } = await import("@/lib/utxo/fee-cap");
    const { observeAssetCapacity, abortObservedCapacity } = await import("@/lib/capacity.server");
    // TSD input is already held by the P2P trade; only its separate TXC carrier fee enters the route ledger.
    const observed = await observeAssetCapacity(trade.seller_id, [{
      phase: "fee_txc", asset: "TXC", address: txc, amount: MAX_SEND_FEE.txc,
      readBalance: async () => {
        const { loadUtxosFor } = await import("@/lib/utxo/io.server");
        const utxos = await loadUtxosFor("txc", txc).catch(() => null);
        return utxos ? utxos.reduce((sum, u) => sum + u.amount, 0) : null;
      },
    }]);
    const terms = {
      _trade: trade.id, _approval: approval.id, _amount_in: amountIn, _shown_out: buyerUsdc,
      _bridge_fee_bps: settings.redeemFeeBps, _fee_txc: MAX_SEND_FEE.txc, _capacity: observed,
    };
    // Audit MR1: a restart goes through its own database rule, which re-checks the admin and the recorded refund.
    const { data: id, error } = retry
      ? await supabaseAdmin.rpc("retry_p2p_mirror_route", { ...terms, _admin: retry.adminId, _refund_txid: retry.refundTxid, _refund_amount: retry.refundAmount })
      : await supabaseAdmin.rpc("reserve_p2p_mirror_route", terms);
    if (error || !id) {
      await abortObservedCapacity(trade.seller_id, observed);
      throw new Error(clean(error?.message ?? "Couldn't reserve the mirrored conversion"));
    }
    if (retry) {
      await message(trade.id, `TSD Bridge refunded the first conversion (refund ${retry.refundTxid} of ${retry.refundAmount.toFixed(2)} TSD confirmed in the seller's pocket). A Seeds admin started a fresh conversion with ${amountIn.toFixed(2)} TSD under the seller's same approval; the buyer still receives exactly ${buyerUsdc.toFixed(2)} USDC.`);
      return id;
    }
    await message(trade.id, `Seller approved conversion of up to ${Number(trade.reserve_amount).toFixed(2)} TSD into exactly ${buyerUsdc.toFixed(2)} USDC. Conversion started with ${amountIn.toFixed(2)} TSD; the buyer waits for USDC, never a TSD substitute.`);
    return id;
  });
}

/**
 * Audit MR1: the one supervised way out of a conversion TSD Bridge refunded. An admin asks; the
 * server proves the refund with the bridge and with Seeds' own node, then starts one fresh conversion
 * under the seller's same used approval. The buyer still gets USDC only; nothing is cancelled.
 */
export async function retryP2pMirrorConversion(tradeId: string, adminId: string): Promise<{ ok: true; routeId: string }> {
  const { data: trade, error: te } = await supabaseAdmin.from("p2p_trades").select("*").eq("id", tradeId).maybeSingle();
  if (te || !trade || trade.asset !== "USDC" || trade.reserve_asset !== "TSD" || !trade.conversion_route_id) {
    throw new Error("This is not a mirrored sale with a started conversion. Nothing was restarted.");
  }
  if (adminId === trade.seller_id || adminId === trade.buyer_id) throw new Error("An admin can't restart a conversion in their own trade.");
  const { data: route, error: re } = await supabaseAdmin.from("tsd_routes")
    .select("id,stage,amount_in,tsd_txid,usdc_txid,bridge_order_id,approval_id,txc_address,approval_origin,parent_id")
    .eq("id", trade.conversion_route_id).maybeSingle();
  if (re || !route || route.approval_origin !== "p2p_mirror" || route.parent_id !== trade.id || !route.approval_id || !route.bridge_order_id) {
    throw new Error("The conversion's records could not be verified. Nothing was restarted.");
  }
  const { approval } = await tradeAndApproval(trade.id, route.approval_id);
  const { getBridgeOrder } = await import("./xchain/tsd-bridge.server");
  const { bridgeProgress } = await import("./xchain/tsd-route");
  const order = await getBridgeOrder(route.bridge_order_id);
  const refundTxid = order.refundTxid ? order.refundTxid.toLowerCase() : null;
  const { fetchOmniTransfer, TSD_PROPERTY_ID } = await import("@/lib/omni.server");
  const transfer = refundTxid && /^[0-9a-f]{64}$/.test(refundTxid) ? await fetchOmniTransfer(refundTxid) : null;
  const problem = mirrorRetryProblem({
    open: P2P_MIRROR_OPEN, tradeStatus: trade.status, routeStage: route.stage, tsdTxid: route.tsd_txid, deliveryTxid: route.usdc_txid,
    approvalTxid: approval.txid, bridgeRefunded: bridgeProgress(order, "buy") === "refunded", refundTxid, transfer,
    sellerTxc: route.txc_address, tsdPropertyId: TSD_PROPERTY_ID,
  });
  if (problem) throw new Error(problem);
  // The database rule matches the refund against what the conversion itself recorded.
  await supabaseAdmin.from("tsd_routes").update({ bridge_out_txid: refundTxid }).eq("id", route.id).eq("stage", "bridging").is("usdc_txid", null);
  // Audit MR5: earlier shortfalls on this sale and this refund's own shortfall both lower the ceiling.
  const { data: earlier, error: ee } = await supabaseAdmin.from("p2p_mirror_retries").select("shortfall").eq("trade_id", trade.id);
  if (ee) throw new Error("Earlier restarts of this sale could not be read. Nothing was restarted.");
  const refundAmount = Number(transfer!.amount);
  const ceiling = mirrorRetryCeiling(Number(trade.reserve_amount), (earlier ?? []).reduce((sum, r) => sum + Number(r.shortfall), 0), Number(route.amount_in), refundAmount);
  const routeId = await createMirrorRoute(trade, approval, { adminId, refundTxid: refundTxid!, refundAmount, ceiling });
  const { alertAdmins } = await import("@/lib/alerts.server");
  await alertAdmins(`🔁 <b>Mirror conversion restarted</b>\nP2P trade ${trade.id.slice(0, 8)}: TSD Bridge refunded the first conversion; an admin started a fresh one. The buyer still waits for USDC.`).catch(() => undefined);
  await Promise.all([
    alert(trade.buyer_id, trade.id, "🔁 TSD Bridge returned the seller's first conversion. Seeds has started a fresh one; your USDC is still on its way and your trade stays reserved."),
    alert(trade.seller_id, trade.id, "🔁 TSD Bridge refunded your first conversion to your pocket. Seeds started a fresh conversion under the approval you already gave; nothing new to approve."),
  ]);
  const { advanceRoute } = await import("./xchain/tsd-route.server");
  await advanceRoute(routeId).catch((e: unknown) => console.error("[p2p-mirror] restarted conversion's first step failed", clean(e)));
  return { ok: true, routeId };
}

/**
 * Called only by the direct TSD→USDC route after its bridge payout. The receipt must
 * prove native USDC reached the seller; the same approval then pays the buyer once.
 */
export async function deliverP2pMirrorRoute(route: Route): Promise<{ txid: string | null; error: string | null }> {
  if (route.approval_origin !== "p2p_mirror" || !route.parent_id || !route.approval_id || !route.bridge_out_txid) {
    return { txid: null, error: mirrorWaitError("The conversion's provenance is incomplete.") };
  }
  const { trade, approval } = await tradeAndApproval(route.parent_id, route.approval_id);
  if (trade.conversion_route_id !== route.id || approval.status !== "used") {
    return { txid: null, error: mirrorWaitError("The trade and approval no longer match this conversion.") };
  }
  const amount = Number(trade.crypto_amount);

  // A saved transaction is never replaced. Only a confirmed successful receipt may close the trade.
  if (approval.txid) {
    const { fetchEvmTxStatus } = await import("@/lib/evm.server");
    const status = await fetchEvmTxStatus("ethereum", approval.txid);
    if ((status.confirmations ?? 0) >= 1 && status.success === true) {
      await completeMirrorTrade(trade, approval.txid);
      return { txid: approval.txid, error: null };
    }
    if ((status.confirmations ?? 0) >= 1 && status.success === false) {
      return { txid: null, error: mirrorWaitError(`The recorded buyer transaction ${approval.txid} reverted. Its signed evidence is retained; no replacement is allowed automatically.`) };
    }
    return { txid: null, error: mirrorWaitError(`Buyer transaction ${approval.txid} is waiting for Ethereum confirmation.`) };
  }

  const { evmRpc } = await import("@/lib/evm.server");
  const receipt = await evmRpc<{ status: string; logs: Array<{ address: string; topics: string[]; data: string }> } | null>("ethereum", "eth_getTransactionReceipt", [route.bridge_out_txid]);
  const paid = receipt ? mirrorBridgePayoutUnits(receipt.logs ?? [], route.evm_address) : 0n;
  const proofProblem = mirrorPayoutProblem({ receiptStatus: receipt?.status ?? null, paidUnits: paid, buyerUsdc: amount });
  if (proofProblem) return { txid: null, error: mirrorWaitError(proofProblem) };

  const { pocketSender, sendFromPocket } = await import("@/lib/pocket-send/pocket.server");
  const sender = await pocketSender(trade.seller_id, "usdc");
  if (!sender.ok) return { txid: null, error: mirrorWaitError(sender.reason) };
  const { p2pExecutionProblem } = await import("./p2p-emergency");
  const termsProblem = p2pExecutionProblem(approval, { linkId: sender.link.id, address: sender.address }, {
    sellerId: trade.seller_id, leg: "usdc", asset: "USDC", amount, to: trade.buyer_address,
  });
  if (termsProblem) return { txid: null, error: mirrorWaitError(termsProblem) };

  let recordedTxid: string | null = null;
  try {
    const sent = await sendFromPocket({
      link: sender.link, leg: "usdc", from: sender.address, to: trade.buyer_address, amount,
      capacity: { kind: "p2p_trade", id: trade.id },
      beforeBroadcast: async (evidence) => {
        if (evidence.nonce === undefined) throw new Error("The buyer payment has no Ethereum nonce. Nothing was sent.");
        const { error } = await supabaseAdmin.rpc("record_p2p_mirror_payment", {
          _route: route.id, _txid: evidence.txid, _raw: evidence.raw ?? "", _chain: evidence.chain, _nonce: evidence.nonce,
        });
        if (error) throw new Error(clean(error.message));
      },
      record: async (txid) => {
        const { recordApprovalTx } = await import("@/lib/pocket-send/approvals.server");
        await recordApprovalTx(approval.id, txid);
        recordedTxid = txid;
      },
    });
    recordedTxid = sent.txid;
    await message(trade.id, `Exact USDC delivery ${amount.toFixed(2)} was broadcast to the buyer in transaction ${sent.txid}. Waiting for Ethereum confirmation; no second payment is allowed.`);
    return { txid: null, error: mirrorWaitError(`Buyer transaction ${sent.txid} is waiting for Ethereum confirmation.`) };
  } catch (e) {
    const reason = clean(e);
    const { recordApprovalError } = await import("@/lib/pocket-send/approvals.server");
    await recordApprovalError(approval.id, reason);
    return { txid: null, error: mirrorWaitError(`${reason}${recordedTxid ? ` Transaction ${recordedTxid} is saved; no replacement will be signed.` : ""}`) };
  }
}

async function completeMirrorTrade(trade: Trade, txid: string) {
  const { data: completed, error } = await supabaseAdmin.from("p2p_trades").update({
    status: "released", released_at: new Date().toISOString(), release_txid: txid,
  }).eq("id", trade.id).in("status", [...live]).select("id");
  if (error) throw new Error("The buyer transaction confirmed, but the trade record needs repair. No second payment is allowed.");
  if (!completed?.length) {
    const { data: current, error: readError } = await supabaseAdmin.from("p2p_trades").select("status,release_txid").eq("id", trade.id).single();
    if (readError || current.status !== "released" || current.release_txid !== txid) throw new Error("The confirmed buyer payment belongs to a different trade state. No second payment is allowed.");
    return;
  }
  await message(trade.id, `Released: ${Number(trade.crypto_amount).toFixed(2)} USDC to the buyer. Ethereum transaction ${txid} is confirmed. Unused TSD cushion stays with the seller.`);
  await Promise.all([
    alert(trade.buyer_id, trade.id, `✅ Your ${Number(trade.crypto_amount).toFixed(2)} USDC is confirmed on Ethereum. Tx ${txid}`),
    alert(trade.seller_id, trade.id, `✅ You delivered ${Number(trade.crypto_amount).toFixed(2)} USDC for $${Number(trade.fiat_amount).toFixed(2)}. Any unused TSD cushion stayed in your pocket.`),
  ]);
}

/** Public-to-the-parties progress only; no raw bytes, approval ids or private link details. */
export async function mirrorProgress(trade: Trade) {
  if (!trade.conversion_route_id) return null;
  const { data: route, error } = await supabaseAdmin.from("tsd_routes")
    .select("stage,amount_in,shown_out,error,tsd_txid,bridge_out_txid,usdc_txid,created_at,updated_at")
    .eq("id", trade.conversion_route_id).eq("parent_id", trade.id).eq("approval_origin", "p2p_mirror").maybeSingle();
  if (error || !route) throw new Error("Couldn't read the mirrored conversion. No new payment was made.");
  return {
    stage: route.stage, tsdIn: Number(route.amount_in), usdcOut: Number(route.shown_out), error: route.error,
    tsdTxid: route.tsd_txid, bridgeTxid: route.bridge_out_txid, deliveryTxid: route.usdc_txid,
    startedAt: route.created_at, updatedAt: route.updated_at,
  };
}

export function mirrorTermsForOpenTrade(usdc: number) {
  return { reserveAsset: "TSD" as const, reserveAmount: mirrorReserveAmount(usdc), coinAsset: USDC_ASSET, usdcContract: BRIDGE_USDC_CONTRACT };
}
