import { supabaseAdmin as db } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import { ECOSYSTEM_TOKENS } from "@/lib/dex/ecosystem-tokens";
import { BRIDGE_USDC_ETH, TSD_DEX, feeNeedWei, swapGasUnits } from "@/lib/dex/swap-rules";
import { requireEthereumMinimum } from "@/lib/swap/minimum";
import { agreedMinimum, floorAmount } from "@/lib/swap/plan";
import { amountToUnits, tokenUnitsFor, unitsToAmount, WRAPPED_NATIVES, type WrappedNative } from "./chain-rules";
import { bridgeRef } from "./bridge-sign";
import { confirmedWrappedReceipt, rebroadcastDue, sameWrapOrder, sellSendGaveUp, wrapOrderProblem, wrappedSellOpen, wrappedSellOpenTo } from "./sell-rules";

type Row = Database["public"]["Tables"]["wrapped_chains"]["Row"];
function token(coin: WrappedNative) {
  const t = ECOSYSTEM_TOKENS.find((x) => x.symbol === WRAPPED_NATIVES[coin].wrapped);
  if (!t) throw new Error("Wrapped coin is not configured.");
  return t;
}

export async function quoteWrappedSell(amount: string, coin: WrappedNative) {
  const u = amountToUnits(amount);
  if (!u || u < WRAPPED_NATIVES[coin].minBridge) throw new Error("Enter an amount above the bridge minimum, with at most eight decimals.");
  const t = token(coin);
  const { quoteRoutes, fromUnits } = await import("@/lib/dex/quote.server");
  const { bridgeSettings } = await import("@/lib/xchain/tsd-bridge.server");
  const { tokenMarket } = await import("@/lib/dex/market.server");
  const [routes, bridge, market] = await Promise.all([quoteRoutes("ethereum", t.address, BRIDGE_USDC_ETH, tokenUnitsFor(coin, u)), bridgeSettings(), tokenMarket("ethereum", t.address, { fresh: true }).catch(() => null)]);
  if (!bridge.live) throw new Error("TSD Bridge is paused.");
  const best = routes[0];
  if (!best || best.amountOut <= 0n) throw new Error(`No Uniswap price for ${t.symbol} → USDC right now.`);
  const usdc = fromUnits(best.amountOut, 6);
  if (usdc < bridge.minAmount) throw new Error(`This sale would produce ${usdc.toFixed(2)} USDC, below TSD Bridge’s ${bridge.minAmount} USDC minimum.`);
  const out = Math.floor(usdc * (1 - bridge.mintFeeBps / 10000) * 1e8) / 1e8;
  return { amountIn: Number(amount), out, usdc, amountUsd: market?.priceUsd != null ? Number(amount) * market.priceUsd : null,
    venueName: best.venueName, gasUnits: swapGasUnits(best.kind, best.path.length - 1, true) + 140000n, bridgeFeeBps: bridge.mintFeeBps,
    symbolIn: coin, ready: wrappedSellOpen() };
}

export async function requestWrappedSell(userId: string, tester: boolean, input: { coin: WrappedNative; amount: string; shownOut: number; slippageBps: number }) {
  const { tsdCompoundPause } = await import("@/lib/xchain/tsd-route");
  const tsdPause = tsdCompoundPause(tester);
  if (tsdPause) throw new Error(tsdPause);
  if (!wrappedSellOpenTo(tester)) throw new Error("Native coin sell-back is prepared but awaiting its security review. Nothing was sent; the order book remains available.");
  const { withPocketSpendLock } = await import("@/lib/set-asides.server");
  return withPocketSpendLock(userId, async () => {
    if (!Number.isInteger(input.slippageBps) || input.slippageBps < 10 || input.slippageBps > 1000) throw new Error("Choose price protection from 0.1% to 10%.");
    const { loadLink } = await import("@/lib/xchain/send.server");
    const l = await loadLink(userId);
    if (!l || l.mode !== "access" || !l.hasKey) throw new Error("This swap needs a linked wallet with instant access. Nothing was sent.");
    const from = l.addresses[WRAPPED_NATIVES[input.coin].pocket];
    const evm = l.addresses.EVM;
    const tsd = l.addresses.TXC;
    if (!from || !evm || !tsd) throw new Error("Your linked pocket is missing the native, Ethereum or TSD address. Check Account → Security.");
    const q = await quoteWrappedSell(input.amount, input.coin);
    requireEthereumMinimum(true, q.amountUsd);
    if (!(input.shownOut > 0) || q.out < input.shownOut * 0.99) throw new Error("The price moved. Get a fresh price before swapping.");
    const { swapLimitsFor } = await import("@/lib/xchain/send-rules");
    const limits = swapLimitsFor(tester);
    if (q.amountUsd == null || q.amountUsd > limits.perSwapUsd) throw new Error("This swap is above your account’s swap limit or its value could not be checked.");
    const { pocketSpendProblem } = await import("@/lib/set-asides.server");
    const leg = input.coin === "TXC" ? "txc" : input.coin === "ISK" ? "isk" : "zcu";
    const why = await pocketSpendProblem(userId, leg, q.amountIn, { address: from, network: input.coin === "ZCU" ? "zcu" : null });
    if (why) throw new Error(why);
    const { withdrawCoin } = await import("@/lib/withdraw/catalog");
    const { readBalance } = await import("@/lib/withdraw/send.server");
    const c = withdrawCoin(input.coin, input.coin.toLowerCase());
    if (!c) throw new Error("Native coin sender unavailable.");
    const bal = await readBalance(c, from);
    const u = amountToUnits(input.amount);
    if (!u || bal.units == null || bal.units <= u * 10n ** BigInt(c.decimals - 8)) throw new Error(`Leave some ${input.coin} in your pocket for its sending fee.`);
    const { dexBalanceOf, dexNetworkFees } = await import("@/lib/dex/swap.server");
    const [eth, fees] = await Promise.all([dexBalanceOf("ethereum", "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", evm), dexNetworkFees("ethereum")]);
    if (eth == null || !fees || eth < feeNeedWei("ethereum", q.gasUnits, fees.maxFeePerGas)) throw new Error("Your Ethereum pocket needs more ETH for the full sale. Nothing was sent.");
    const { assertSwapLaneFree } = await import("@/lib/swap/lanes.server");
    const { wrappedChainLanes } = await import("@/lib/swap/lanes");
    await assertSwapLaneFree(userId, { kind: "wrapped_chain", lanes: wrappedChainLanes(input.coin), passes: [] });
    const t = token(input.coin);
    const { data: id, error } = await db.rpc("reserve_wrapped_sell", { _row: { user_id: userId, link_id: l.id, coin: input.coin, pocket: evm, native_address: from, tsd_address: tsd,
      amount_in: q.amountIn, amount_usd: q.amountUsd, per_swap_max_usd: limits.perSwapUsd, daily_max_usd: limits.dailyUsd, shown_out: input.shownOut, min_out: agreedMinimum(input.shownOut, input.slippageBps), slippage_bps: input.slippageBps, token_in: t.address, token_out: BRIDGE_USDC_ETH } });
    if (error || !id) throw new Error(error?.message ?? "Could not reserve this sale.");
    try {
      const { requestSendApproval } = await import("@/lib/pocket-send/approvals.server");
      const ap = await requestSendApproval({ userId, linkId: l.id, purpose: "wrapped_chain", refId: id, leg: "wrapped_chain:sell", asset: input.coin, amount: q.amountIn, from, to: tsd,
        what: `Sell ${q.amountIn} ${input.coin} for about ${input.shownOut} TSD (at least ${agreedMinimum(input.shownOut, input.slippageBps)}): wrap at 0% → Uniswap → TSD Bridge. Every payout goes to your own pocket. If the pool sale stops, the wrapped coin stays in your Ethereum pocket.`, meta: { coin: input.coin } });
      const saved = await db.from("wrapped_chains").update({ approval_id: ap.id }).eq("id", id);
      if (saved.error) throw saved.error;
      return { id, approvalExpiresAt: ap.expires_at };
    } catch (e) {
      await db.from("wrapped_chains").update({ status: "cancelled", error: "Approval request could not be saved. Nothing was sent." }).eq("id", id).eq("status", "awaiting_approval");
      throw e;
    }
  });
}

async function receiptConfirmed(r: Row, txid: string, coin: WrappedNative): Promise<boolean> {
  const { evmRpc } = await import("@/lib/evm.server");
  const t = token(coin);
  const receipt = await evmRpc<{ status: string; blockNumber: string; logs: { address: string; topics: string[]; data: string }[] }>("ethereum", "eth_getTransactionReceipt", [txid]);
  if (!receipt || !r.bridge_amount) return false;
  const tip = await evmRpc<string>("ethereum", "eth_blockNumber", []);
  const expected = amountToUnits(r.bridge_amount);
  if (!tip || !expected) return false;
  const transfer = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const amounts = receipt.logs.filter((x) => x.address.toLowerCase() === t.address.toLowerCase() && x.topics[0]?.toLowerCase() === transfer && x.topics[2]?.toLowerCase() === `0x${r.pocket.slice(2).padStart(64, "0")}`).map((x) => BigInt(x.data));
  return confirmedWrappedReceipt({ status: receipt.status, confirmations: Number(BigInt(tip) - BigInt(receipt.blockNumber) + 1n), amountsToPocket: amounts, expected: tokenUnitsFor(coin, expected) });
}

/** Called only under the existing wrapped-chain claim; never broadcasts without the parent's spent approval. */
/** Re-sends the identical saved bytes (same txid); never signs anything new. */
async function rebroadcastSell(r: Row, coin: WrappedNative) {
  const claim = await db.from("wrapped_chains").update({ send_rebroadcast_at: new Date().toISOString() }).eq("id", r.id).eq("status", "unwrapping").select("id");
  if (claim.error || !claim.data?.length) return;
  const { withdrawCoin } = await import("@/lib/withdraw/catalog");
  const c = withdrawCoin(coin, coin.toLowerCase());
  try {
    if (c?.kind === "evm" && c.evmChain) {
      const { sendRawTransaction } = await import("@/lib/evm.server");
      await sendRawTransaction(c.evmChain, r.send_raw!);
    } else if (c?.kind === "utxo" && c.utxoChain) {
      const { broadcastFor } = await import("@/lib/utxo/io.server");
      await broadcastFor(c.utxoChain, r.send_raw!);
    }
  } catch { /* already known or mined: the bridge order status decides, nothing new is signed */ }
}

export async function nativeSellStep(r: Row): Promise<boolean> {
  const coin = r.coin as WrappedNative;
  const { loadLink } = await import("@/lib/xchain/send.server");
  const link = await loadLink(r.user_id);
  const save = async (status: string, extra: Partial<Row> = {}) => {
    const { error } = await db.from("wrapped_chains").update({ status, step_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...extra }).eq("id", r.id);
    if (error) throw error;
    return status !== r.status;
  };
  if (!link || link.id !== r.link_id || link.mode !== "access" || !link.hasKey || link.addresses[WRAPPED_NATIVES[coin].pocket] !== r.txc_address || link.addresses.TXC !== r.tsd_address || link.addresses.EVM?.toLowerCase() !== r.pocket) {
    return save(r.send_txid ? "kept_mid" : "cancelled", { error: "Your linked pocket changed. Seeds stopped; a recorded payment is never sent again." });
  }
  if (r.status === "approved" && !r.wrapped_units) {
    if (r.send_txid) return save("unwrapping");
    // Audit NS3: a send that keeps failing (e.g. too little left for its fee) must end, not retry forever.
    if (sellSendGaveUp(r.step_at ?? r.created_at, Date.now())) return save("failed", { error: `Seeds couldn't send your ${coin} within 30 minutes (often too little left for the network fee). Nothing was sent.` });
    const units = amountToUnits(String(r.amount_in));
    if (!units) throw new Error("Unreadable sale amount.");
    const { createBridgeOrder, getBridgeOrder } = await import("./bridge-client.server");
    let o = r.bridge_order_id ? await getBridgeOrder(coin, r.bridge_order_id) : null;
    if (!r.bridge_order_id) {
      const result = await createBridgeOrder(coin, { direction: "wrap", amount: unitsToAmount(units), payoutAddress: r.pocket, refundAddress: r.txc_address, seedsRef: bridgeRef(r.id, 1) });
      if (!result.ok) throw new Error(`The bridge could not create this wrap: ${result.error}`);
      o = result.order;
      const rec = await db.from("wrapped_chains").update({ bridge_order_id: o.id, bridge_deposit: o.depositAddress, bridge_amount: unitsToAmount(units) }).eq("id", r.id);
      if (rec.error) throw rec.error;
    }
    if (!o) throw new Error("The wrap bridge did not answer; waiting.");
    const why = wrapOrderProblem(coin, o, units, Date.now());
    if (why || (r.bridge_deposit && o.depositAddress !== r.bridge_deposit)) return save("failed", { error: why ?? "The bridge deposit address changed. Nothing was sent." });
    const { withdrawCoin } = await import("@/lib/withdraw/catalog");
    const { sendWithdrawal, destinationProblem } = await import("@/lib/withdraw/send.server");
    const c = withdrawCoin(coin, coin.toLowerCase());
    if (!c) throw new Error("Native sender missing.");
    // Audit NS1: never trust one bridge answer — read the order again and require the identical deposit terms.
    const again = await getBridgeOrder(coin, o.id);
    const reread = sameWrapOrder(o, again) ?? wrapOrderProblem(coin, again!, units, Date.now());
    if (reread) return save("failed", { error: reread });
    const destinationWhy = await destinationProblem(c, o.depositAddress, r.txc_address);
    if (destinationWhy) return save("failed", { error: destinationWhy });
    await sendWithdrawal(c, link, r.txc_address, o.depositAddress, units * 10n ** BigInt(c.decimals - 8), async (hash, _meta, raw) => {
      // Audit NS2: keep the exact signed bytes with the txid so a crash can rebroadcast the same payment.
      if (!raw) throw new Error("The signed payment couldn't be saved. Nothing was sent.");
      const result = await db.from("wrapped_chains").update({ send_txid: hash, send_raw: raw }).eq("id", r.id).eq("status", "approved").is("send_txid", null).select("id");
      if (result.error || !result.data?.length) throw new Error("This payment has already been recorded. Nothing else was sent.");
    }, undefined, false, "", { kind: "wrapped_sell", id: r.id });
    return save("unwrapping");
  }
  if (r.status === "unwrapping") {
    if (!r.bridge_order_id || !r.send_txid) throw new Error("Recorded wrap payment evidence is missing.");
    const { getBridgeOrder } = await import("./bridge-client.server");
    const o = await getBridgeOrder(coin, r.bridge_order_id);
    if (!o) return false;
    if (o.status === "refunded" || o.status === "failed") return save("failed", { error: `The wrap bridge reports ${o.status}; the team must verify the refund. Nothing is re-sent.` });
    if (o.status === "awaiting_deposit" && r.send_raw && rebroadcastDue(r.send_rebroadcast_at ?? r.step_at, Date.now())) {
      await rebroadcastSell(r, coin);
      return false;
    }
    if (o.status !== "paid" || !o.payoutTxid || !(await receiptConfirmed(r, o.payoutTxid, coin))) return false;
    const u = amountToUnits(r.bridge_amount ?? "");
    if (!u) throw new Error("Wrapped amount missing.");
    return save("approved", { wrapped_units: tokenUnitsFor(coin, u).toString(), payout_txid: o.payoutTxid });
  }
  if (r.status === "approved" && r.wrapped_units) {
    if (r.leg1_id) return save("leg1");
    const earlier = await db.from("dex_swaps").select("id").eq("wrapped_chain_id", r.id).maybeSingle();
    if (earlier.data) return save("leg1", { leg1_id: earlier.data.id });
    const { requestDexSwap } = await import("@/lib/dex/swap.server");
    const { isTesterUser } = await import("@/lib/ai/execute.server");
    const child = await requestDexSwap(r.user_id, await isTesterUser(r.user_id), { network: "ethereum", tokenIn: token(coin).address, tokenOut: TSD_DEX, amount: floorAmount(Number(r.amount_in), 8), shownOut: Number(r.shown_out), slippageBps: r.slippage_bps }, { wrappedChainId: r.id });
    return save("leg1", { leg1_id: child.id });
  }
  if (r.status === "leg1" && r.leg1_id) {
    const { advanceDexSwap } = await import("@/lib/dex/swap.server");
    await advanceDexSwap(r.leg1_id);
    const { data: child } = await db.from("dex_swaps").select("status, amount_out, error").eq("id", r.leg1_id).maybeSingle();
    if (child?.status === "done") return save("done", { amount_out: child.amount_out });
    if (child && ["failed", "kept_usdc", "cancelled", "expired", "declined"].includes(child.status)) return save("kept_mid", { error: `The sale stopped: ${child.error ?? child.status}. Your unsold wrapped coin or intermediate USDC remains in your own pocket.` });
  }
  return false;
}