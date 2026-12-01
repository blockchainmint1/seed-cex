/**
 * One-tap TSD -> TXC through wTXC — server orchestrator. Rules: chain-rules.ts; bridge calls: bridge-client.server.ts.
 *
 * Fixed order, every step fails closed:
 *  1. request: server quote at most 1% worse than shown, free TSD checked, lanes checked, reserve_wrapped_chain,
 *     ONE Telegram Approve (purpose wrapped_chain) for the whole swap.
 *  2. Approve tap: spent once. Step 1 = an ordinary TSD pool swap (TSD Bridge -> USDC -> Uniswap -> wTXC) tagged
 *     dex_swaps.wrapped_chain_id, which the database lets past its own Telegram step only for this approved swap.
 *     Adopted, never started twice.
 *  3. Step 2 hands the bridge exactly the wTXC step 1's receipt showed (never wTXC the member already held):
 *     one bridge order per swap (seedsRef = bridgeRef(id, 1), so retries return the same order), the order must be
 *     0% and on Ethereum, the order is recorded before the send, and the send's hash is recorded before broadcast.
 *     A recorded send is never re-sent. The bridge pays real TXC to the member's own TXC pocket.
 * The every-minute job (/api/public/jobs/tsd-routes), the Telegram tap and My swaps call advanceWrappedChain.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { requireEthereumMinimum } from "@/lib/swap/minimum";
import type { Database } from "@/integrations/supabase/types";
import { ECOSYSTEM_TOKENS } from "@/lib/dex/ecosystem-tokens";
import { BRIDGE_USDC_ETH, TSD_DEX, afterBridgeFeeUnits, feeNeedWei, feeProblem } from "@/lib/dex/swap-rules";
import { agreedMinimum } from "@/lib/swap/plan";
import { bridgeRef } from "./bridge-sign";
import { WRAPPED_CHAIN_TESTERS_ONLY, WRAPPED_DECIMALS, amountToUnits, bridgeOrderProblem, isWrappedTerminal, unitsToAmount, unwrapUnits, wrappedBuyGasUnits, wrappedChainLabel, type WrappedChainStatus } from "./chain-rules";

type Row = Database["public"]["Tables"]["wrapped_chains"]["Row"];
const WTXC = ECOSYSTEM_TOKENS.find((t) => t.symbol === "wTXC")!;
const OPEN = "(done,failed,kept_mid,declined,expired,cancelled)";
const clean = (m: string) => m.replace(/^.*?ERROR:\s*/i, "").trim();
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n >= 1 ? 4 : 8 });
const minutesSince = (iso: string) => (Date.now() - Date.parse(iso)) / 60_000;
const WTXC_IN = "Your wTXC is in your Ethereum pocket; you can unwrap it later or swap it on Seeds → Swap.";

/* ---------------------------------- quote ---------------------------------- */

export async function quoteWrappedBuy(amount: string) {
  const n = Number(amount);
  if (!/^\d+(\.\d{1,8})?$/.test(amount) || !(n > 0)) throw new Error("Enter an amount above zero (at most 8 decimal places).");
  const { bridgeSettings, tsdBridgeConfigured } = await import("@/lib/xchain/tsd-bridge.server");
  if (!tsdBridgeConfigured()) throw new Error("TSD Bridge isn't connected.");
  const st = await bridgeSettings();
  if (!st.live) throw new Error("TSD Bridge is paused right now.");
  if (n < st.minAmount) throw new Error(`TSD Bridge's minimum is ${st.minAmount} TSD.`);
  if (st.maxAmount && n > st.maxAmount) throw new Error(`TSD Bridge's maximum is ${st.maxAmount} TSD.`);
  const { quoteRoutes, toUnits, fromUnits } = await import("@/lib/dex/quote.server");
  const usdcUnits = afterBridgeFeeUnits(toUnits(amount, 6), st.redeemFeeBps);
  const best = (await quoteRoutes("ethereum", BRIDGE_USDC_ETH, WTXC.address, usdcUnits))[0];
  if (!best || best.amountOut <= 0n) throw new Error("No Uniswap pool trades USDC → wTXC right now.");
  const out = fromUnits(best.amountOut, WRAPPED_DECIMALS);
  return { amountIn: n, usdc: fromUnits(usdcUnits, 6), wrapped: out, out, venueName: best.venueName, bridgeFeeBps: st.redeemFeeBps,
    gasUnits: wrappedBuyGasUnits(best.kind, best.path.length - 1) };
}

/* ---------------------------------- request ---------------------------------- */

export type WrappedBuyRequest = { amount: string; shownOut: number; slippageBps: number };

export async function requestWrappedBuy(userId: string, tester: boolean, input: WrappedBuyRequest) {
  const { withPocketSpendLock } = await import("@/lib/set-asides.server");
  return withPocketSpendLock(userId, () => requestUnlocked(userId, tester, input));
}

async function requestUnlocked(userId: string, tester: boolean, input: WrappedBuyRequest) {
  if (WRAPPED_CHAIN_TESTERS_ONLY && !tester) throw new Error("TSD → TXC through Uniswap is open to beta testers for now.");
  if (!Number.isInteger(input.slippageBps) || input.slippageBps < 10 || input.slippageBps > 1000) throw new Error("Pick a price protection between 0.1% and 10%.");
  if (!process.env.WTXC_SECRET) throw new Error("The wTXC bridge isn't connected right now.");
  const { loadLink } = await import("@/lib/xchain/send.server");
  const link = await loadLink(userId);
  if (!link || link.mode !== "access" || !link.hasKey || !link.addresses.EVM || !link.addresses.TXC) throw new Error("Link a trading pocket that Seeds can send from first.");
  const { data: prof } = await supabaseAdmin.from("profiles").select("telegram_verified").eq("id", userId).maybeSingle();
  if (prof?.telegram_verified !== true && !(await (await import("@/lib/approval-pin/method.server")).canApproveSends(userId))) throw new Error("Connect Telegram first: every swap waits for your Approve tap there.");

  const q = await quoteWrappedBuy(input.amount);
  requireEthereumMinimum(true, q.amountIn);
  if (!(q.out >= input.shownOut * 0.99)) throw new Error(`The price moved more than 1% since you looked (now about ${fmt(q.out)} TXC). Check the new quote and try again.`);
  const { freeTsdFor } = await import("@/lib/xchain/tsd-route.server");
  const free = await freeTsdFor(userId, link.addresses.TXC);
  if (free == null) throw new Error("Couldn't read your TSD balance. Try again in a minute.");
  if (free < q.amountIn) throw new Error(`Your trading pocket has ${fmt(free)} TSD free to swap.`);
  // Live reads only: budget the pool's approval/reset/swap AND the final bridge transfer.
  // This is a preflight, not an ETH reservation or a guarantee against later gas rises.
  const { dexBalanceOf, dexNetworkFees } = await import("@/lib/dex/swap.server");
  const [fees, eth] = await Promise.all([
    dexNetworkFees("ethereum"),
    dexBalanceOf("ethereum", "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", link.addresses.EVM),
  ]);
  if (!fees || eth == null) throw new Error("Couldn't check your ETH balance and Ethereum fees. Nothing was started; try again in a minute.");
  const gasWhy = feeProblem("ethereum", { needWei: feeNeedWei("ethereum", q.gasUnits, fees.maxFeePerGas), haveWei: eth, valueWei: 0n });
  if (gasWhy) throw new Error(`${gasWhy} This includes the pool swap and the final wTXC transfer to the bridge.`);
  const { assertSwapLaneFree } = await import("@/lib/swap/lanes.server");
  const { wrappedChainLanes, TSD_PASSES } = await import("@/lib/swap/lanes");
  await assertSwapLaneFree(userId, { kind: "wrapped_chain", lanes: wrappedChainLanes(), passes: TSD_PASSES });

  const min = agreedMinimum(input.shownOut, input.slippageBps);
  const { data: id, error } = await supabaseAdmin.rpc("reserve_wrapped_chain", {
    _row: { user_id: userId, link_id: link.id, direction: "buy", coin: "TXC", pocket: link.addresses.EVM, txc_address: link.addresses.TXC,
      amount_in: q.amountIn, amount_usd: Math.round(q.amountIn * 100) / 100, shown_out: input.shownOut, min_out: min, slippage_bps: input.slippageBps } as never,
  });
  if (error || !id) throw new Error(clean(error?.message ?? "Could not start this swap."));
  const chainId = id as string;
  try {
    const { requestSendApproval } = await import("@/lib/pocket-send/approvals.server");
    const ap = await requestSendApproval({
      userId, linkId: link.id, purpose: "wrapped_chain", refId: chainId, leg: "wrapped_chain:buy", asset: "TSD", amount: q.amountIn,
      from: link.addresses.TXC, to: link.addresses.TXC,
      what: `Swap ${fmt(q.amountIn)} TSD to about ${fmt(input.shownOut)} TXC (at least ${fmt(min)} wTXC on Uniswap) in two steps: TSD → wTXC on Uniswap, then wTXC → TXC at 0% through the wTXC bridge. Every step pays your own pocket.`,
      meta: { coin: "TXC" },
    });
    await supabaseAdmin.from("wrapped_chains").update({ approval_id: ap.id, updated_at: new Date().toISOString() }).eq("id", chainId);
    return { id: chainId, approvalExpiresAt: ap.expires_at };
  } catch (e) {
    await supabaseAdmin.from("wrapped_chains").update({ status: "cancelled", error: (e instanceof Error ? e.message : String(e)).slice(0, 300), updated_at: new Date().toISOString() }).eq("id", chainId);
    throw e;
  }
}

export async function cancelWrappedChain(userId: string, id: string) {
  const { data } = await supabaseAdmin.from("wrapped_chains").update({ status: "cancelled", error: "Cancelled on the Swap page", updated_at: new Date().toISOString() })
    .eq("id", id).eq("user_id", userId).eq("status", "awaiting_approval").select("id");
  if (!data?.length) throw new Error("This swap can't be cancelled any more.");
  const { cancelApprovals } = await import("@/lib/pocket-send/approvals.server");
  await cancelApprovals({ purpose: "wrapped_chain", refId: id }, "You cancelled this swap on the Swap page.");
}

/* ---------------------------------- advance ---------------------------------- */

async function claim(id: string): Promise<Row | null> {
  const now = new Date();
  const { data } = await supabaseAdmin.from("wrapped_chains").update({ working_until: new Date(now.getTime() + 120_000).toISOString() })
    .eq("id", id).not("status", "in", OPEN).or(`working_until.is.null,working_until.lt.${now.toISOString()}`).select("*").maybeSingle();
  return (data as Row | null) ?? null;
}
async function save(id: string, patch: Partial<Row>) {
  const { error } = await supabaseAdmin.from("wrapped_chains").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(`Could not record the swap: ${error.message}`);
}
const move = (status: WrappedChainStatus, extra: Partial<Row> = {}): Partial<Row> => ({ status, step_at: new Date().toISOString(), error: null, ...extra });

async function linkStillSame(r: Row) {
  const { loadLink } = await import("@/lib/xchain/send.server");
  const link = await loadLink(r.user_id);
  if (!link || link.id !== r.link_id || link.mode !== "access" || !link.hasKey) return null;
  if ((link.addresses.EVM ?? "").toLowerCase() !== r.pocket || link.addresses.TXC !== r.txc_address) return null;
  return link;
}

async function step(r: Row): Promise<boolean> {
  const status = r.status as WrappedChainStatus;
  const go = async (patch: Partial<Row>) => {
    await save(r.id, patch);
    const changed = patch.status !== undefined && patch.status !== status;
    if (changed && (patch.status === "kept_mid" || patch.status === "failed")) {
      const { alertSwapStopped } = await import("@/lib/swap/stop-alert.server");
      void alertSwapStopped({ userId: r.user_id, id: r.id, what: `${fmt(Number(r.amount_in))} TSD → TXC (via wTXC)`, was: status, now: String(patch.status), why: patch.error }).catch(() => undefined);
    }
    return changed;
  };

  switch (status) {
    case "awaiting_approval": {
      if (!r.approval_id) return go(minutesSince(r.created_at) > 20 ? move("expired") : {});
      const { data: ap } = await supabaseAdmin.from("send_approvals").select("status, expires_at, from_address").eq("id", r.approval_id).maybeSingle();
      if (!ap) return go(move("cancelled", { error: "The approval request is missing." }));
      if (ap.status === "declined") return go(move("declined", { error: "Declined in Telegram. Nothing was sent." }));
      if (ap.status === "cancelled") return go(move("cancelled", { error: "The approval request was closed. Nothing was sent." }));
      if (ap.status === "expired" || (ap.status === "pending" && Date.parse(ap.expires_at) <= Date.now())) return go(move("expired", { error: "Not approved in time. Nothing was sent." }));
      if (ap.status !== "approved") return go({});
      if (!(await linkStillSame(r))) return go(move("cancelled", { error: "Your wallet link changed since this request. Nothing was sent." }));
      const { spendApproval } = await import("@/lib/pocket-send/approvals.server");
      await spendApproval({ purpose: "wrapped_chain", id: r.approval_id, leg: "wrapped_chain:buy", userId: r.user_id, linkId: r.link_id, amount: Number(r.amount_in), from: ap.from_address, to: r.txc_address, meta: { coin: "TXC" } });
      return go(move("approved"));
    }

    case "approved": {
      if (r.leg1_id) return go(move("leg1"));
      const { data: earlier } = await supabaseAdmin.from("dex_swaps").select("id").eq("user_id", r.user_id).eq("wrapped_chain_id", r.id).limit(1);
      if (earlier?.[0]) return go(move("leg1", { leg1_id: earlier[0].id }));
      if (!(await linkStillSame(r))) return go(move("failed", { error: "Your trading pocket was unlinked, so Seeds stopped this swap. Nothing was sent." }));
      try {
        const { requestDexSwap } = await import("@/lib/dex/swap.server");
        const { isTesterUser } = await import("@/lib/ai/execute.server");
        const res = await requestDexSwap(r.user_id, await isTesterUser(r.user_id), {
          network: "ethereum", tokenIn: TSD_DEX, tokenOut: WTXC.address, amount: String(r.amount_in), shownOut: Number(r.shown_out), slippageBps: r.slippage_bps,
        }, { wrappedChainId: r.id });
        return go(move("leg1", { leg1_id: res.id }));
      } catch (e) {
        const { data: after } = await supabaseAdmin.from("dex_swaps").select("id").eq("user_id", r.user_id).eq("wrapped_chain_id", r.id).limit(1);
        if (after?.[0]) return go(move("leg1", { leg1_id: after[0].id }));
        return go(move("failed", { error: `${e instanceof Error ? e.message : String(e)} Nothing was sent.`.slice(0, 300) }));
      }
    }

    case "leg1": {
      const { advanceDexSwap } = await import("@/lib/dex/swap.server");
      await advanceDexSwap(r.leg1_id!).catch(() => undefined);
      const { data: d } = await supabaseAdmin.from("dex_swaps").select("status, received_units, error").eq("id", r.leg1_id!).maybeSingle();
      if (!d) return go({});
      if (d.status === "done") {
        const got = d.received_units ? BigInt(d.received_units) : 0n;
        const min = amountToUnits(Number(r.min_out).toFixed(8)) ?? 0n;
        if (got <= 0n) return go(move("kept_mid", { error: `Step 1 finished but no wTXC showed in the receipt; the team will check. ${WTXC_IN}` }));
        if (got < min) return go(move("kept_mid", { wrapped_units: got.toString(), error: `Step 1 delivered less wTXC than your minimum. ${WTXC_IN}` }));
        return go(move("wrapped", { wrapped_units: got.toString() }));
      }
      if (d.status === "kept_usdc") return go(move("kept_mid", { error: `Step 1 stopped: ${d.error ?? "the pool price moved"}. Your USDC is in your Ethereum pocket.`.slice(0, 300) }));
      if (["failed", "declined", "expired", "cancelled"].includes(d.status)) return go(move("failed", { error: `Step 1 stopped: ${d.error ?? d.status}`.slice(0, 300) }));
      return go(minutesSince(r.step_at) > 60 && !r.error ? { error: "Step 1 is taking longer than usual; the team will check. Nothing is re-sent." } : {});
    }

    case "wrapped": {
      if (r.send_txid) return go(move("unwrapping"));
      const link = await linkStillSame(r);
      if (!link) return go(move("kept_mid", { error: `Your trading pocket was unlinked, so Seeds stopped before step 2. ${WTXC_IN}` }));
      const received = r.wrapped_units ? BigInt(r.wrapped_units) : null;
      const { withdrawCoin } = await import("@/lib/withdraw/catalog");
      const coin = withdrawCoin("wTXC", "ethereum");
      if (!coin) return go(move("kept_mid", { error: `Seeds can't send wTXC right now. ${WTXC_IN}` }));
      const { balanceOf } = await import("@/lib/dex/swap.server");
      const bal = await balanceOf("ethereum", WTXC.address, r.pocket).catch(() => null);
      const units = r.bridge_amount ? amountToUnits(r.bridge_amount) : unwrapUnits(received, bal);
      if (units == null) {
        if (bal == null && minutesSince(r.step_at) < 60) return go({ error: "Ethereum didn't answer; retrying." });
        return go(move("kept_mid", { error: `The wTXC from step 1 isn't all in your pocket any more, so Seeds didn't unwrap it. ${WTXC_IN}` }));
      }
      // One bridge order per swap: the same seedsRef always returns the same order and payout address.
      const { createBridgeOrder, getBridgeOrder } = await import("./bridge-client.server");
      let order = r.bridge_order_id ? await getBridgeOrder("TXC", r.bridge_order_id).catch(() => null) : null;
      if (!r.bridge_order_id) {
        const res = await createBridgeOrder("TXC", { direction: "unwrap", amount: unitsToAmount(units), payoutAddress: r.txc_address, refundAddress: link.addresses.EVM!, seedsRef: bridgeRef(r.id, 1) }).catch((e) => ({ ok: false as const, status: 0, error: String(e) }));
        if (!res.ok) {
          if ((res.status === 429 || res.status === 503 || res.status === 0) && minutesSince(r.step_at) < 60) return go({ error: `The wTXC bridge is busy (${res.error}); retrying.`.slice(0, 300) });
          return go(move("kept_mid", { error: `The wTXC bridge refused the unwrap (${res.error}). ${WTXC_IN}`.slice(0, 300) }));
        }
        order = res.order;
        await save(r.id, { bridge_order_id: order.id, bridge_deposit: order.depositAddress, bridge_amount: unitsToAmount(units) });
        r = { ...r, bridge_order_id: order.id, bridge_deposit: order.depositAddress, bridge_amount: unitsToAmount(units) };
      }
      if (!order) return go({ error: "The wTXC bridge didn't answer; retrying." });
      const why = bridgeOrderProblem(order, units, Date.now());
      if (why || order.depositAddress.toLowerCase() !== (r.bridge_deposit ?? "").toLowerCase()) {
        return go(move("kept_mid", { error: `${why ?? "The bridge changed its deposit address."} Nothing was sent. ${WTXC_IN}`.slice(0, 300) }));
      }
      try {
        const { sendWithdrawal } = await import("@/lib/withdraw/send.server");
        const txid = await sendWithdrawal(coin, link, link.addresses.EVM!, r.bridge_deposit!, units, async (hash) => {
          // Recorded before broadcast, and only once: a recorded send is never repeated.
          const { data: rec, error: recErr } = await supabaseAdmin.from("wrapped_chains").update({ send_txid: hash, updated_at: new Date().toISOString() })
            .eq("id", r.id).eq("status", "wrapped").is("send_txid", null).select("id");
          if (recErr || !rec?.length) throw new Error("This swap changed while the send was being prepared. Nothing was sent.");
        });
        return go(move("unwrapping", { send_txid: txid }));
      } catch (e) {
        const { data: now } = await supabaseAdmin.from("wrapped_chains").select("send_txid").eq("id", r.id).maybeSingle();
        if (now?.send_txid) return go(move("unwrapping", { error: "The wTXC send was signed; waiting for the bridge to see it. Nothing is re-sent." }));
        const m = e instanceof Error ? e.message : String(e);
        if (minutesSince(r.step_at) < 30) return go({ error: `${m} Retrying.`.slice(0, 300) });
        return go(move("kept_mid", { error: `${m} ${WTXC_IN}`.slice(0, 300) }));
      }
    }

    case "unwrapping": {
      const { getBridgeOrder } = await import("./bridge-client.server");
      const o = await getBridgeOrder("TXC", r.bridge_order_id!).catch(() => null);
      if (!o) return go({ error: "The wTXC bridge didn't answer; retrying." });
      if (o.status === "paid") {
        const out = amountToUnits(o.expectedOut);
        const got = out == null ? null : Number(out) / 1e8;
        try { const { notifyUser } = await import("@/lib/telegram.server"); await notifyUser(r.user_id, "notify_settlement", `Swap done: ${fmt(Number(r.amount_in))} TSD → ${got != null ? fmt(got) : "your"} TXC, in your own TXC pocket.`); } catch { /* alert only */ }
        return go(move("done", { amount_out: got, payout_txid: o.payoutTxid ?? null }));
      }
      if (o.status === "failed" || o.status === "refunded") {
        return go(move("failed", { error: `The wTXC bridge marked the unwrap ${o.status}${o.holdReason ? ` (${o.holdReason})` : ""}. The bridge team returns coins by hand; Seeds and the bridge team have been alerted.`.slice(0, 300) }));
      }
      return go(minutesSince(r.step_at) > 90 && !r.error ? { error: "The bridge is taking longer than usual; the team will check. Nothing is re-sent." } : {});
    }
    default:
      return go({});
  }
}

export async function advanceWrappedChain(id: string): Promise<void> {
  for (let i = 0; i < 5; i++) {
    const r = await claim(id);
    if (!r) return;
    let changed = false;
    try {
      changed = await step(r);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("wrapped chain step failed", id, r.status, msg);
      await save(id, { error: msg.slice(0, 300) }).catch(() => undefined);
    } finally {
      await supabaseAdmin.from("wrapped_chains").update({ working_until: null }).eq("id", id);
    }
    if (!changed) return;
  }
}

export async function advanceOpenWrappedChains(): Promise<{ checked: number }> {
  const { data } = await supabaseAdmin.from("wrapped_chains").select("id").not("status", "in", OPEN).order("created_at", { ascending: true }).limit(25);
  for (const r of data ?? []) await advanceWrappedChain(r.id).catch((e) => console.error("wrapped chain advance failed", r.id, e));
  return { checked: data?.length ?? 0 };
}

export async function listWrappedChains(userId: string) {
  const { data: open } = await supabaseAdmin.from("wrapped_chains").select("id").eq("user_id", userId).not("status", "in", OPEN).limit(3);
  for (const r of open ?? []) await advanceWrappedChain(r.id).catch(() => undefined);
  const { data, error } = await supabaseAdmin.from("wrapped_chains")
    .select("id, status, amount_in, shown_out, amount_out, error, created_at, leg1_id, bridge_order_id, send_txid, payout_txid")
    .eq("user_id", userId).order("created_at", { ascending: false }).limit(20);
  if (error) throw new Error(error.message);
  const legIds = (data ?? []).map((r) => r.leg1_id).filter(Boolean) as string[];
  const legs = legIds.length ? (await supabaseAdmin.from("dex_swaps").select("id, swap_txid").in("id", legIds)).data ?? [] : [];
  return (data ?? []).map((r) => ({
    id: r.id, status: r.status, label: wrappedChainLabel(r.status), terminal: isWrappedTerminal(r.status), error: r.error, created_at: r.created_at,
    amount_in: Number(r.amount_in), shown_out: Number(r.shown_out), amount_out: r.amount_out == null ? null : Number(r.amount_out),
    poolTx: legs.find((l) => l.id === r.leg1_id)?.swap_txid ?? null, bridgeOrder: r.bridge_order_id, sendTx: r.send_txid, payoutTx: r.payout_txid,
  }));
}
