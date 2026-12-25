/**
 * One-tap TSD -> TXC / ISK / ZCU through wTXC / wISK / wZCU — server orchestrator (per-coin settings in chain-rules WRAPPED_NATIVES). Rules: chain-rules.ts; bridge calls: bridge-client.server.ts.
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
import { WRAPPED_CHAIN_TESTERS_ONLY, WRAPPED_NATIVES, amountToUnits, bridgeOrderProblem, isWrappedNative, isWrappedTerminal, tokenUnitsFor, unitsToAmount, unwrapBridgeUnits, wrappedBuyGasUnits, wrappedMinimumProblem, wrappedChainLabel, wrappedCoinClosed, type WrappedChainStatus, type WrappedNative } from "./chain-rules";
import { BRIDGES } from "./bridge-sign";
import { SWAP_COINS } from "@/lib/xchain/assets";
import { floorAmount } from "@/lib/swap/plan";
import { ethToHandOn } from "@/lib/hype-chain/rules";
import { fromWei, toWei } from "@/lib/relay/rules";

type Row = Database["public"]["Tables"]["wrapped_chains"]["Row"];
const tokenOf = (coin: WrappedNative) => ECOSYSTEM_TOKENS.find((t) => t.symbol === WRAPPED_NATIVES[coin].wrapped)!;
const coinOf = (r: { coin: string }): WrappedNative => (isWrappedNative(r.coin) ? r.coin : "TXC");
const OPEN = "(done,failed,kept_mid,declined,expired,cancelled)";
const clean = (m: string) => m.replace(/^.*?ERROR:\s*/i, "").trim();
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n >= 1 ? 4 : 8 });
const minutesSince = (iso: string) => (Date.now() - Date.parse(iso)) / 60_000;
/** "tsd" or a lowercase Ethereum coin address. */
export const TSD_IN = "tsd";
const isTsdIn = (t: string | null | undefined) => !t || t === TSD_IN;
const isWrappedIn = (coin: WrappedNative, t: string) => !isTsdIn(t) && t.toLowerCase() === tokenOf(coin).address.toLowerCase();
const inSymbol = (t: string) => (isTsdIn(t) ? "TSD" : t === "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" ? "ETH" : t === BRIDGE_USDC_ETH.toLowerCase() ? "USDC" : ECOSYSTEM_TOKENS.find((x) => x.address.toLowerCase() === t)?.symbol ?? "tokens");
const ETH_NATIVE = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
/** What the member started with: the first-hop coin when there is one (BTC, DASH…), else the Ethereum coin / TSD. */
const symIn = (r: { token_in: string; pre_coin?: string | null }) => (r.pre_coin ? preSymbol(r.pre_coin) : inSymbol(r.token_in));
const preSymbol = (id: string) => SWAP_COINS.find((c) => c.id === id)?.symbol ?? id;
const keptEth = "Your ETH is in your Ethereum pocket; you can swap it on Seeds → Swap when you like.";
const keptIn = (coin: WrappedNative) => `Your ${WRAPPED_NATIVES[coin].wrapped} is in your Ethereum pocket; you can unwrap it later or swap it on Seeds → Swap.`;

/* ---------------------------------- quote ---------------------------------- */

export async function quoteWrappedBuy(amount: string, coin: WrappedNative = "TXC", tokenIn: string = TSD_IN, preCoin?: string) {
  const q = await quoteWrappedBuyAny(amount, coin, tokenIn, preCoin);
  // Audit DN3: an amount the bridge could never pay out is refused at the quote, before anything starts.
  const tooSmall = wrappedMinimumProblem(coin, q.out);
  if (tooSmall) throw new Error(`${tooSmall} Enter a larger amount.`);
  return q;
}
async function quoteWrappedBuyAny(amount: string, coin: WrappedNative, tokenIn: string, preCoin?: string) {
  const T = tokenOf(coin);
  const n = Number(amount);
  if (!/^\d+(\.\d{1,8})?$/.test(amount) || !(n > 0)) throw new Error("Enter an amount above zero (at most 8 decimal places).");
  if (preCoin) return quoteFromCoin(amount, coin, preCoin);
  if (!isTsdIn(tokenIn)) return quoteFromToken(amount, coin, tokenIn.toLowerCase());
  const { bridgeSettings, tsdBridgeConfigured } = await import("@/lib/xchain/tsd-bridge.server");
  if (!tsdBridgeConfigured()) throw new Error("TSD Bridge isn't connected.");
  const st = await bridgeSettings();
  if (!st.live) throw new Error("TSD Bridge is paused right now.");
  if (n < st.minAmount) throw new Error(`TSD Bridge's minimum is ${st.minAmount} TSD.`);
  if (st.maxAmount && n > st.maxAmount) throw new Error(`TSD Bridge's maximum is ${st.maxAmount} TSD.`);
  const { quoteRoutes, toUnits, fromUnits } = await import("@/lib/dex/quote.server");
  const usdcUnits = afterBridgeFeeUnits(toUnits(amount, 6), st.redeemFeeBps);
  const best = (await quoteRoutes("ethereum", BRIDGE_USDC_ETH, T.address, usdcUnits))[0];
  if (!best || best.amountOut <= 0n) throw new Error(`No Uniswap pool trades USDC → ${T.symbol} right now.`);
  const out = fromUnits(best.amountOut, T.decimals);
  return { amountIn: n, usdc: fromUnits(usdcUnits, 6), wrapped: out, out, venueName: best.venueName, bridgeFeeBps: st.redeemFeeBps,
    gasUnits: wrappedBuyGasUnits(best.kind, best.path.length - 1), symbolIn: "TSD", amountUsd: n as number | null };
}

/** Any Ethereum coin -> wrapped coin on a pool (or the wrapped coin itself) -> unwrap at 0%. */
async function quoteFromToken(amount: string, coin: WrappedNative, tokenIn: string) {
  const T = tokenOf(coin);
  const n = Number(amount);
  const { quoteRoutes, toUnits, fromUnits } = await import("@/lib/dex/quote.server");
  const { dexCoinInfo } = await import("@/lib/dex/swap.server");
  const { tokenMarket } = await import("@/lib/dex/market.server");
  const info = await dexCoinInfo("ethereum", tokenIn);
  if (!info) throw new Error("That address isn't a coin on Ethereum.");
  const units = toUnits(amount, info.decimals);
  const market = await tokenMarket("ethereum", tokenIn, { fresh: true }).catch(() => null);
  const usd = market?.priceUsd != null ? n * market.priceUsd : null;
  if (isWrappedIn(coin, tokenIn)) {
    return { amountIn: n, usdc: 0, wrapped: n, out: n, venueName: `${T.symbol} bridge`, bridgeFeeBps: 0, gasUnits: (await import("./chain-rules")).WRAPPED_UNWRAP_GAS_UNITS, symbolIn: info.symbol, amountUsd: usd };
  }
  const best = (await quoteRoutes("ethereum", tokenIn, T.address, units))[0];
  if (!best || best.amountOut <= 0n) throw new Error(`No Uniswap pool trades ${info.symbol} → ${T.symbol} right now.`);
  const out = fromUnits(best.amountOut, T.decimals);
  return { amountIn: n, usdc: 0, wrapped: out, out, venueName: best.venueName, bridgeFeeBps: 0,
    gasUnits: wrappedBuyGasUnits(best.kind, best.path.length - 1), symbolIn: info.symbol, amountUsd: usd };
}

/** Gas kept back from the ETH a first hop delivers: the pool swap plus the final unwrap transfer, at 1.5x today's fee. */
async function firstHopFeeWei(gasUnits: bigint): Promise<bigint> {
  const { dexNetworkFees } = await import("@/lib/dex/swap.server");
  const f = await dexNetworkFees("ethereum");
  if (!f) throw new Error("Ethereum didn't answer. Try again in a minute.");
  return (gasUnits * f.maxFeePerGas * 15n) / 10n;
}

/** ETH (wei) a first hop's arrival hands to the pool step, after its own gas; null = too small. */
async function quoteHandOn(ethOut: number, coin: WrappedNative) {
  const probe = await quoteFromToken(floorAmount(ethOut, 8), coin, ETH_NATIVE);
  const fee = await firstHopFeeWei(probe.gasUnits);
  const outWei = toWei(floorAmount(ethOut, 8));
  if (!outWei || outWei <= fee) return null;
  const handEth = floorAmount(fromWei(outWei - fee), 8);
  return { handEth, feeWei: fee, q: await quoteFromToken(handEth, coin, ETH_NATIVE) };
}

/** Any THORChain/Maya coin Seeds can send -> ETH (own pocket) -> wrapped coin on a pool -> unwrap at 0%. */
async function quoteFromCoin(amount: string, coin: WrappedNative, preCoin: string) {
  const k = SWAP_COINS.find((c) => c.id === preCoin), e = SWAP_COINS.find((c) => c.id === "ETH");
  if (!k || !e || k.id === "ETH") throw new Error("Pick a coin.");
  const { bestX } = await import("@/lib/hype-chain/hype-chain.server");
  const h1 = await bestX(k, e, Number(amount));
  if (!h1) throw new Error(`THORChain and Maya have no ${k.symbol} → ETH route right now.`);
  const h = await quoteHandOn(h1.out, coin);
  if (!h) throw new Error("Too small: the ETH from step 1 wouldn't cover Ethereum's network fees. Swap a little more.");
  return { ...h.q, amountIn: Number(amount), symbolIn: k.symbol, amountUsd: h1.inputUsd, mid: h1.out, preProtocol: h1.protocol as "thorchain" | "maya" };
}

/* ---------------------------------- request ---------------------------------- */

export type WrappedBuyRequest = { amount: string; shownOut: number; slippageBps: number; coin?: WrappedNative; tokenIn?: string; preCoin?: string };

export async function requestWrappedBuy(userId: string, tester: boolean, input: WrappedBuyRequest) {
  const { TSD_ROUTE_APPROVAL_PAUSE } = await import("@/lib/xchain/tsd-route");
  if (TSD_ROUTE_APPROVAL_PAUSE && isTsdIn(input.tokenIn?.toLowerCase())) throw new Error(TSD_ROUTE_APPROVAL_PAUSE);
  const { withPocketSpendLock } = await import("@/lib/set-asides.server");
  return withPocketSpendLock(userId, () => requestUnlocked(userId, tester, input));
}

async function requestUnlocked(userId: string, tester: boolean, input: WrappedBuyRequest) {
  const coin: WrappedNative = input.coin ?? "TXC";
  const C = WRAPPED_NATIVES[coin];
  const closed = wrappedCoinClosed(coin);
  if (closed) throw new Error(closed);
  if (WRAPPED_CHAIN_TESTERS_ONLY && !tester) throw new Error(`TSD → ${coin} through Uniswap isn't open to all members right now.`);
  if (!Number.isInteger(input.slippageBps) || input.slippageBps < 10 || input.slippageBps > 1000) throw new Error("Pick a price protection between 0.1% and 10%.");
  if (!process.env[BRIDGES[coin].secretEnv]) throw new Error(`The ${C.wrapped} bridge isn't connected right now.`);
  const { loadLink } = await import("@/lib/xchain/send.server");
  const link = await loadLink(userId);
  if (!link) throw new Error("No trading pocket is linked. Open Account → Security to link your wallet before swapping. Nothing was sent.");
  if (link.mode !== "access") throw new Error('Your wallet is linked in “Approve every trade” mode (view-only). Seeds can see your balances but cannot send this swap. Open Account → Security and re-link your wallet with instant access. Nothing was sent.');
  if (!link.hasKey) throw new Error("Your wallet is linked, but Seeds does not have the sending access needed for this swap. Open Account → Security and re-link your wallet with instant access. Nothing was sent.");
  if (!link.addresses.EVM || !link.addresses.TXC || !link.addresses[C.pocket]) throw new Error(`Your wallet is linked, but this swap needs readable Ethereum, TEXITcoin and ${coin} pocket addresses. Open Account → Security to check your linked coins. Nothing was sent.`);
  const { data: prof } = await supabaseAdmin.from("profiles").select("telegram_verified").eq("id", userId).maybeSingle();
  if (prof?.telegram_verified !== true && !(await (await import("@/lib/approval-pin/method.server")).canApproveSends(userId))) throw new Error("Connect Telegram first: every swap waits for your Approve tap there.");

  const payout = link.addresses[C.pocket]!;
  const pre = input.preCoin ? SWAP_COINS.find((c) => c.id === input.preCoin) ?? null : null;
  if (input.preCoin && (!pre || pre.id === "ETH")) throw new Error("Pick a coin.");
  const { sendSource } = await import("@/lib/xchain/send-rules");
  const preSrc = pre ? sendSource(pre)?.pocket : undefined;
  const preFrom = preSrc ? link.addresses[preSrc] ?? null : null;
  if (pre && !preFrom) throw new Error(`Seeds can't send ${pre.symbol} from your pocket yet.`);
  const tokenIn = pre ? ETH_NATIVE : (input.tokenIn ?? TSD_IN).toLowerCase();
  const q = await quoteWrappedBuy(input.amount, coin, tokenIn, pre?.id);
  // Fresh server value of the INPUT coin; a missing price fails closed (src/lib/swap/AGENTS.md).
  requireEthereumMinimum(true, q.amountUsd);
  if (!(q.out >= input.shownOut * 0.99)) throw new Error(`The price moved more than 1% since you looked (now about ${fmt(q.out)} ${coin}). Check the new quote and try again.`);
  let valueWei = 0n;
  if (pre) {
    // Coins set aside for open orders stay put; the send itself re-reads the live balance.
    const { legForSwapAsset } = await import("@/lib/set-asides");
    const held = legForSwapAsset(pre.asset);
    if (held) {
      const { pocketSpendProblem } = await import("@/lib/set-asides.server");
      const why = await pocketSpendProblem(userId, held, q.amountIn, { address: preFrom!, network: null });
      if (why) throw new Error(why);
    }
  } else if (isTsdIn(tokenIn)) {
    const { freeTsdFor } = await import("@/lib/xchain/tsd-route.server");
    const free = await freeTsdFor(userId, link.addresses.TXC);
    if (free == null) throw new Error("Couldn't read your TSD balance. Try again in a minute.");
    if (free < q.amountIn) throw new Error(`Your trading pocket has ${fmt(free)} TSD free to swap.`);
  } else {
    const { dexBalanceOf: balOf, dexCoinInfo } = await import("@/lib/dex/swap.server");
    const { toUnits } = await import("@/lib/dex/quote.server");
    const info = await dexCoinInfo("ethereum", tokenIn);
    if (!info) throw new Error("That address isn't a coin on Ethereum.");
    const need = toUnits(input.amount, info.decimals);
    const bal = await balOf("ethereum", tokenIn, link.addresses.EVM).catch(() => null);
    if (bal == null) throw new Error("Couldn't read your Ethereum pocket. Try again in a minute.");
    if (bal < need) throw new Error(`Your pocket holds less than ${fmt(q.amountIn)} ${q.symbolIn} on Ethereum.`);
    const { legForEvmToken } = await import("@/lib/set-asides");
    const held = legForEvmToken("ethereum", tokenIn === "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" ? null : tokenIn);
    if (held) {
      const { pocketSpendProblem } = await import("@/lib/set-asides.server");
      const why = await pocketSpendProblem(userId, held, q.amountIn, { address: link.addresses.EVM, network: "ethereum" });
      if (why) throw new Error(why);
    }
    if (tokenIn === "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee") valueWei = need;
  }
  // Live reads only: budget the pool's approval/reset/swap AND the final bridge transfer.
  // This is a preflight, not an ETH reservation or a guarantee against later gas rises.
  const { dexBalanceOf, dexNetworkFees } = await import("@/lib/dex/swap.server");
  // With a first hop, Ethereum's fees come out of the ETH that arrives (quoteHandOn), not the member's own ETH.
  if (!pre) {
  const [fees, eth] = await Promise.all([
    dexNetworkFees("ethereum"),
    dexBalanceOf("ethereum", "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", link.addresses.EVM),
  ]);
  if (!fees || eth == null) throw new Error("Couldn't check your ETH balance and Ethereum fees. Nothing was started; try again in a minute.");
  const gasWhy = feeProblem("ethereum", { needWei: feeNeedWei("ethereum", q.gasUnits, fees.maxFeePerGas), haveWei: eth, valueWei });
  if (gasWhy) throw new Error(`${gasWhy} This includes the pool swap and the final ${C.wrapped} transfer to the bridge.`);
  }
  const { assertSwapLaneFree } = await import("@/lib/swap/lanes.server");
  const { wrappedChainLanes, TSD_PASSES, dexLanes } = await import("@/lib/swap/lanes");
  const { ETH_LANE, assetLane } = await import("@/lib/swap/lanes");
  const lanes = isTsdIn(tokenIn) ? wrappedChainLanes(coin) : [...new Set([...wrappedChainLanes(coin), ...dexLanes("ethereum", tokenIn, tokenOf(coin).address), ...(pre ? [ETH_LANE, assetLane(pre.asset)].filter((x): x is string => !!x) : [])])];
  await assertSwapLaneFree(userId, { kind: "wrapped_chain", lanes, passes: isTsdIn(tokenIn) ? TSD_PASSES : [] });

  const min = agreedMinimum(input.shownOut, input.slippageBps);
  // Audit DN3: even the least the member agreed to receive must be an amount the bridge can pay out.
  const minWhy = wrappedMinimumProblem(coin, min);
  if (minWhy) throw new Error(`${minWhy} Nothing was started; enter a larger amount.`);
  const { data: id, error } = await supabaseAdmin.rpc("reserve_wrapped_chain", {
    _row: { user_id: userId, link_id: link.id, direction: "buy", coin, pocket: link.addresses.EVM, txc_address: payout,
      amount_in: q.amountIn, amount_usd: Math.round((q.amountUsd ?? 0) * 100) / 100, shown_out: input.shownOut, min_out: min, slippage_bps: input.slippageBps, token_in: tokenIn,
      pre_coin: pre?.id ?? "", pre_protocol: pre ? (q as { preProtocol?: string }).preProtocol ?? "" : "",
      // Audit GD1/XC3: the wrapped coin bought is fixed in the same insert; the database refuses a pool step buying anything else.
      token_out: tokenOf(coin).address.toLowerCase() } as never,
  });
  if (error || !id) throw new Error(clean(error?.message ?? "Could not start this swap."));
  const chainId = id as string;
  try {
    const { tapTokenLabel } = await import("./chain-rules");
    const symTap = pre || isTsdIn(tokenIn) ? q.symbolIn : tapTokenLabel(q.symbolIn, tokenIn);
    const { requestSendApproval } = await import("@/lib/pocket-send/approvals.server");
    const ap = await requestSendApproval({
      userId, linkId: link.id, purpose: "wrapped_chain", refId: chainId, leg: "wrapped_chain:buy", asset: q.symbolIn, amount: q.amountIn,
      from: pre ? preFrom! : isTsdIn(tokenIn) ? link.addresses.TXC : link.addresses.EVM, to: payout,
      what: pre
        ? `Swap ${fmt(q.amountIn)} ${symTap} to about ${fmt(input.shownOut)} ${coin} (at least ${fmt(min)} ${C.wrapped} on Uniswap): ${symTap} → ETH (${(q as { preProtocol?: string }).preProtocol === "maya" ? "Maya" : "THORChain"}) → ${C.wrapped} on Uniswap → ${coin} at 0% through the ${C.wrapped} bridge. Every step pays your own pocket. If the price falls below your minimum after step 1, your ETH stays in your own Ethereum pocket.`
        : isWrappedIn(coin, tokenIn)
        ? `Unwrap ${fmt(q.amountIn)} ${C.wrapped} to ${coin} at 0% through the ${C.wrapped} bridge, paid to your own ${coin} pocket.`
        : `Swap ${fmt(q.amountIn)} ${symTap} to about ${fmt(input.shownOut)} ${coin} (at least ${fmt(min)} ${C.wrapped} on Uniswap): ${symTap} → ${C.wrapped} on Uniswap → ${coin} at 0% through the ${C.wrapped} bridge. Every step pays your own pocket.`,
      meta: { coin },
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
  if ((link.addresses.EVM ?? "").toLowerCase() !== r.pocket || link.addresses[WRAPPED_NATIVES[coinOf(r)].pocket] !== r.txc_address) return null;
  return link;
}

async function step(r: Row): Promise<boolean> {
  const status = r.status as WrappedChainStatus;
  const coin = coinOf(r);
  const C = WRAPPED_NATIVES[coin];
  const T = tokenOf(coin);
  const WIN = keptIn(coin);
  const W = C.wrapped;
  const go = async (patch: Partial<Row>) => {
    await save(r.id, patch);
    const changed = patch.status !== undefined && patch.status !== status;
    if (changed && (patch.status === "kept_mid" || patch.status === "failed")) {
      const { alertSwapStopped } = await import("@/lib/swap/stop-alert.server");
      void alertSwapStopped({ userId: r.user_id, id: r.id, what: `${fmt(Number(r.amount_in))} ${symIn(r)} → ${coin} (via ${W})`, was: status, now: String(patch.status), why: patch.error }).catch(() => undefined);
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
      if (r.direction !== "sell" && !(await linkStillSame(r))) return go(move("cancelled", { error: "Your wallet link changed since this request. Nothing was sent." }));
      const { spendApproval } = await import("@/lib/pocket-send/approvals.server");
      const destination = r.direction === "sell" ? r.tsd_address : r.txc_address;
      if (!destination) return go(move("cancelled", { error: "This swap has no recorded receiving address. Nothing was sent." }));
      await spendApproval({ purpose: "wrapped_chain", id: r.approval_id, leg: `wrapped_chain:${r.direction}`, userId: r.user_id, linkId: r.link_id, amount: Number(r.amount_in), from: ap.from_address, to: destination, meta: { coin } });
      return go(move("approved"));
    }
    case "approved":
    case "unwrapping":
    case "leg1":
      if (r.direction === "sell") {
        const { nativeSellStep } = await import("./sell.server");
        return nativeSellStep(r);
      }
      break;
  }

  switch (status) {

    case "approved": {
      if (r.leg1_id) return go(move("leg1"));
      // First hop (BTC, DASH…): coin -> ETH into the member's own EVM pocket, tagged with this swap, never re-sent.
      if (r.pre_coin && r.leg1_amount == null) {
        if (r.pre_send_id) return go(move("pre"));
        const link = await linkStillSame(r);
        if (!link) return go(move("failed", { error: "Your trading pocket was unlinked, so Seeds stopped this swap. Nothing was sent." }));
        if (r.eth_baseline_wei == null) {
          const { dexBalanceOf } = await import("@/lib/dex/swap.server");
          const before = await dexBalanceOf("ethereum", ETH_NATIVE, r.pocket).catch(() => null);
          if (before == null) return go({ error: "Couldn't read your ETH balance before step 1; retrying." });
          await save(r.id, { eth_baseline_wei: before.toString() });
          r = { ...r, eth_baseline_wei: before.toString() };
        }
        const adopted = await preSince(r);
        if (adopted) return go(move("pre", { pre_send_id: adopted }));
        const k = SWAP_COINS.find((c) => c.id === r.pre_coin), e = SWAP_COINS.find((c) => c.id === "ETH")!;
        if (!k) return go(move("failed", { error: "Unknown starting coin. Nothing was sent." }));
        const { bestX } = await import("@/lib/hype-chain/hype-chain.server");
        const h = await bestX(k, e, Number(r.amount_in)).catch(() => null);
        if (!h) {
          if (minutesSince(r.step_at) < 30) return go({ error: `No ${k.symbol} → ETH price right now; retrying.` });
          return go(move("failed", { error: `THORChain and Maya had no ${k.symbol} → ETH route for 30 minutes. Nothing was sent.` }));
        }
        const { sendSwapFromPocket, PriceMovedError, RouteUnavailableError } = await import("@/lib/xchain/send.server");
        const { sendSource } = await import("@/lib/xchain/send-rules");
        const chosen = r.pre_protocol === "maya" ? "maya" : "thorchain";
        const order = [chosen, ...k.protocols.filter((p) => p !== chosen && e.protocols.includes(p) && sendSource(k, p) !== null)] as Array<"thorchain" | "maya">;
        let last = "No swap network can take step 1 right now.";
        for (const protocol of order) {
          try {
            const sent = await sendSwapFromPocket(r.user_id, false, { from: k.id, to: "ETH", amount: floorAmount(Number(r.amount_in), 8), destination: link.addresses.EVM!, shownOut: h.out, protocol }, { routeId: r.id, tolerance: 0.02 });
            if ("needsApproval" in sent && sent.needsApproval) throw new Error("A chained swap pays only your own pocket.");
            return go(move("pre", { pre_send_id: (sent as { id: string }).id }));
          } catch (err) {
            const after = await preSince(r);
            if (after) return go(move("pre", { pre_send_id: after }));
            if (err instanceof PriceMovedError) return go(move("failed", { error: "The price moved before step 1. Nothing was sent." }));
            if (err instanceof RouteUnavailableError) { last = err.message; continue; }
            return go(move("failed", { error: `${err instanceof Error ? err.message : String(err)} Nothing was sent.`.slice(0, 300) }));
          }
        }
        return go(move("failed", { error: `${last} Nothing was sent.`.slice(0, 300) }));
      }
      // Starting from the wrapped coin itself: no pool step, unwrap exactly the approved amount.
      if (isWrappedIn(coin, r.token_in)) {
        const units = amountToUnits(Number(r.amount_in).toFixed(8));
        if (units == null || units <= 0n) return go(move("failed", { error: "Amount unreadable. Nothing was sent." }));
        return go(move("wrapped", { wrapped_units: tokenUnitsFor(coin, units).toString() }));
      }
      const { data: earlier } = await supabaseAdmin.from("dex_swaps").select("id").eq("user_id", r.user_id).eq("wrapped_chain_id", r.id).limit(1);
      if (earlier?.[0]) return go(move("leg1", { leg1_id: earlier[0].id }));
      if (!(await linkStillSame(r))) return go(move("failed", { error: "Your trading pocket was unlinked, so Seeds stopped this swap. Nothing was sent." }));
      try {
        const { requestDexSwap } = await import("@/lib/dex/swap.server");
        const { isTesterUser } = await import("@/lib/ai/execute.server");
        const res = await requestDexSwap(r.user_id, await isTesterUser(r.user_id), {
          network: "ethereum", tokenIn: isTsdIn(r.token_in) ? TSD_DEX : r.token_in, tokenOut: T.address, amount: String(r.leg1_amount ?? r.amount_in),
          shownOut: r.leg1_amount != null ? (await quoteFromToken(String(r.leg1_amount), coin, ETH_NATIVE)).out : Number(r.shown_out), slippageBps: r.slippage_bps,
        }, { wrappedChainId: r.id });
        return go(move("leg1", { leg1_id: res.id }));
      } catch (e) {
        const { data: after } = await supabaseAdmin.from("dex_swaps").select("id").eq("user_id", r.user_id).eq("wrapped_chain_id", r.id).limit(1);
        if (after?.[0]) return go(move("leg1", { leg1_id: after[0].id }));
        return go(move("failed", { error: `${e instanceof Error ? e.message : String(e)} Nothing was sent.`.slice(0, 300) }));
      }
    }

    case "pre": {
      const { refreshSwapSends } = await import("@/lib/xchain/send.server");
      await refreshSwapSends(r.user_id).catch(() => undefined);
      const { data: x } = await supabaseAdmin.from("swap_sends").select("status, txid, protocol, error").eq("id", r.pre_send_id!).maybeSingle();
      const sym = symIn(r);
      if (!x) return go({});
      if (x.status === "refunded" || x.status === "failed") return go(move("failed", { error: `Step 1 (${sym} → ETH) stopped: ${x.error ?? x.status}. Any refund goes back to your ${sym} pocket.`.slice(0, 300) }));
      if (x.status !== "done") return go(minutesSince(r.step_at) > 120 && !r.error ? { error: "Step 1 is taking longer than usual; the team will check. Nothing is re-sent." } : {});
      const { paidOut } = await import("@/lib/hype-chain/hype-chain.server");
      const paid = x.txid ? await paidOut(x.protocol === "maya" ? "maya" : "thorchain", x.txid, "ETH.ETH").catch(() => null) : null;
      const { dexBalanceOf } = await import("@/lib/dex/swap.server");
      const bal = await dexBalanceOf("ethereum", ETH_NATIVE, r.pocket).catch(() => null);
      const reported = paid == null ? null : toWei(floorAmount(paid, 8));
      let fee: bigint | null = null;
      try { fee = paid == null ? null : await firstHopFeeWei((await quoteFromToken(floorAmount(paid, 8), coin, ETH_NATIVE)).gasUnits); } catch { fee = null; }
      const hand = fee == null ? null : ethToHandOn(reported, bal, r.eth_baseline_wei == null ? null : BigInt(r.eth_baseline_wei), fee);
      if (hand == null) {
        if (minutesSince(r.step_at) < 30) return go({ error: "Waiting for the ETH from step 1 to show in your pocket." });
        return go(move("kept_mid", { error: `The ETH from step 1 didn't show up in your pocket in time, or wouldn't cover Ethereum's fees. ${keptEth}` }));
      }
      const handEth = floorAmount(fromWei(hand), 8);
      const fresh = await quoteFromToken(handEth, coin, ETH_NATIVE).catch(() => null);
      if (!fresh || !(fresh.out >= Number(r.min_out))) {
        if (minutesSince(r.step_at) < 30) return go({ error: fresh ? `The ${W} price is below your minimum right now; checking again.` : "No Uniswap price right now; retrying." });
        return go(move("kept_mid", { error: `${fresh ? `Step 2 would have delivered less ${W} than your minimum` : "No Uniswap price for 30 minutes"}, so Seeds stopped. ${keptEth}` }));
      }
      return go(move("approved", { leg1_amount: Number(handEth) }));
    }

    case "leg1": {
      const { advanceDexSwap } = await import("@/lib/dex/swap.server");
      await advanceDexSwap(r.leg1_id!).catch(() => undefined);
      const { data: d } = await supabaseAdmin.from("dex_swaps").select("status, received_units, error").eq("id", r.leg1_id!).maybeSingle();
      if (!d) return go({});
      if (d.status === "done") {
        const got = d.received_units ? BigInt(d.received_units) : 0n;
        const min = tokenUnitsFor(coin, amountToUnits(Number(r.min_out).toFixed(8)) ?? 0n);
        if (got <= 0n) return go(move("kept_mid", { error: `Step 1 finished but no ${W} showed in the receipt; the team will check. ${WIN}` }));
        if (got < min) return go(move("kept_mid", { wrapped_units: got.toString(), error: `Step 1 delivered less ${W} than your minimum. ${WIN}` }));
        return go(move("wrapped", { wrapped_units: got.toString() }));
      }
      if (d.status === "kept_usdc") return go(move("kept_mid", { error: `Step 1 stopped: ${d.error ?? "the pool price moved"}. Your USDC is in your Ethereum pocket.`.slice(0, 300) }));
      if (d.status === "failed" && !isTsdIn(r.token_in)) return go(move("failed", { error: `Step 1 stopped: ${d.error ?? "failed"}. Your ${inSymbol(r.token_in)} stays in your Ethereum pocket.`.slice(0, 300) }));
      if (["failed", "declined", "expired", "cancelled"].includes(d.status)) return go(move("failed", { error: `Step 1 stopped: ${d.error ?? d.status}`.slice(0, 300) }));
      return go(minutesSince(r.step_at) > 60 && !r.error ? { error: "Step 1 is taking longer than usual; the team will check. Nothing is re-sent." } : {});
    }

    case "wrapped": {
      if (r.send_txid) return go(move("unwrapping"));
      const link = await linkStillSame(r);
      if (!link) return go(move("kept_mid", { error: `Your trading pocket was unlinked, so Seeds stopped before step 2. ${WIN}` }));
      const received = r.wrapped_units ? BigInt(r.wrapped_units) : null;
      const { withdrawCoin } = await import("@/lib/withdraw/catalog");
      const wcoin = withdrawCoin(W, "ethereum");
      if (!wcoin) return go(move("kept_mid", { error: `Seeds can't send ${W} right now. ${WIN}` }));
      const { balanceOf } = await import("@/lib/dex/swap.server");
      const bal = await balanceOf("ethereum", T.address, r.pocket).catch(() => null);
      // units = 8-decimal bridge amount; sendUnits = the exact token units that pay it (wZCU has 18 decimals).
      const units = r.bridge_amount ? amountToUnits(r.bridge_amount) : unwrapBridgeUnits(coin, received, bal);
      if (units == null) {
        if (bal == null && minutesSince(r.step_at) < 60) return go({ error: "Ethereum didn't answer; retrying." });
        if (received != null && bal != null && bal >= received) {
          return go(move("kept_mid", { error: `Step 1 delivered less ${W} than the smallest amount the bridge can pay out, so Seeds didn't unwrap it; the team will check. ${WIN}` }));
        }
        return go(move("kept_mid", { error: `The ${W} from step 1 isn't all in your pocket any more, so Seeds didn't unwrap it. ${WIN}` }));
      }
      // One bridge order per swap: the same seedsRef always returns the same order and payout address.
      const { createBridgeOrder, getBridgeOrder } = await import("./bridge-client.server");
      let order = r.bridge_order_id ? await getBridgeOrder(coin, r.bridge_order_id).catch(() => null) : null;
      if (!r.bridge_order_id) {
        const res = await createBridgeOrder(coin, { direction: "unwrap", amount: unitsToAmount(units), payoutAddress: r.txc_address, refundAddress: link.addresses.EVM!, seedsRef: bridgeRef(r.id, 1) }).catch((e) => ({ ok: false as const, status: 0, error: String(e) }));
        if (!res.ok) {
          if ((res.status === 429 || res.status === 503 || res.status === 0) && minutesSince(r.step_at) < 60) return go({ error: `The ${W} bridge is busy (${res.error}); retrying.`.slice(0, 300) });
          return go(move("kept_mid", { error: `The ${W} bridge refused the unwrap (${res.error}). ${WIN}`.slice(0, 300) }));
        }
        order = res.order;
        await save(r.id, { bridge_order_id: order.id, bridge_deposit: order.depositAddress, bridge_amount: unitsToAmount(units) });
        r = { ...r, bridge_order_id: order.id, bridge_deposit: order.depositAddress, bridge_amount: unitsToAmount(units) };
      }
      if (!order) return go({ error: `The ${W} bridge didn't answer; retrying.` });
      const why = bridgeOrderProblem(order, units, Date.now());
      if (why || order.depositAddress.toLowerCase() !== (r.bridge_deposit ?? "").toLowerCase()) {
        return go(move("kept_mid", { error: `${why ?? "The bridge changed its deposit address."} Nothing was sent. ${WIN}`.slice(0, 300) }));
      }
      try {
        const { sendWithdrawal } = await import("@/lib/withdraw/send.server");
        const txid = await sendWithdrawal(wcoin, link, link.addresses.EVM!, r.bridge_deposit!, tokenUnitsFor(coin, units), async (hash) => {
          // Recorded before broadcast, and only once: a recorded send is never repeated.
          const { data: rec, error: recErr } = await supabaseAdmin.from("wrapped_chains").update({ send_txid: hash, updated_at: new Date().toISOString() })
            .eq("id", r.id).eq("status", "wrapped").is("send_txid", null).select("id");
          if (recErr || !rec?.length) throw new Error("This swap changed while the send was being prepared. Nothing was sent.");
        }, undefined, false, "", { kind: "wrapped_chain", id: r.id });
        return go(move("unwrapping", { send_txid: txid }));
      } catch (e) {
        const { data: now } = await supabaseAdmin.from("wrapped_chains").select("send_txid").eq("id", r.id).maybeSingle();
        if (now?.send_txid) return go(move("unwrapping", { error: `The ${W} send was signed; waiting for the bridge to see it. Nothing is re-sent.` }));
        const m = e instanceof Error ? e.message : String(e);
        if (minutesSince(r.step_at) < 30) return go({ error: `${m} Retrying.`.slice(0, 300) });
        return go(move("kept_mid", { error: `${m} ${WIN}`.slice(0, 300) }));
      }
    }

    case "unwrapping": {
      const { getBridgeOrder } = await import("./bridge-client.server");
      const o = await getBridgeOrder(coin, r.bridge_order_id!).catch(() => null);
      if (!o) return go({ error: `The ${W} bridge didn't answer; retrying.` });
      if (o.status === "paid") {
        const out = amountToUnits(o.expectedOut);
        const got = out == null ? null : Number(out) / 1e8;
        try { const { notifyUser } = await import("@/lib/telegram.server"); await notifyUser(r.user_id, "notify_settlement", `Swap done: ${fmt(Number(r.amount_in))} ${symIn(r)} → ${got != null ? fmt(got) : "your"} ${coin}, in your own ${coin} pocket.`); } catch { /* alert only */ }
        return go(move("done", { amount_out: got, payout_txid: o.payoutTxid ?? null }));
      }
      if (o.status === "failed" || o.status === "refunded") {
        return go(move("failed", { error: `The ${W} bridge marked the unwrap ${o.status}${o.holdReason ? ` (${o.holdReason})` : ""}. The bridge team returns coins by hand; Seeds and the bridge team have been alerted.`.slice(0, 300) }));
      }
      // wZCU can hold an order for its admin (on_hold / refunding): wait, never re-send.
      if ((o.status === "on_hold" || o.status === "refunding") && !r.error) return go({ error: `The ${W} bridge is reviewing this unwrap (${o.status}${o.holdReason ? `: ${o.holdReason}` : ""}). Nothing is re-sent; the team will check.`.slice(0, 300) });
      return go(minutesSince(r.step_at) > 90 && !r.error ? { error: "The bridge is taking longer than usual; the team will check. Nothing is re-sent." } : {});
    }
    default:
      return go({});
  }
}

/** A first-hop send this swap already started since the step began (never start a second one). */
async function preSince(r: Row): Promise<string | null> {
  const { data } = await supabaseAdmin.from("swap_sends").select("id").eq("user_id", r.user_id).eq("parent_id", r.id).gte("created_at", r.step_at)
    .order("created_at", { ascending: false }).limit(1);
  return (data?.[0] as { id: string } | undefined)?.id ?? null;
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
    .select("id, direction, coin, token_in, pre_coin, pre_send_id, leg1_amount, status, amount_in, shown_out, amount_out, error, created_at, leg1_id, bridge_order_id, send_txid, payout_txid")
    .eq("user_id", userId).order("created_at", { ascending: false }).limit(20);
  if (error) throw new Error(error.message);
  const legIds = (data ?? []).map((r) => r.leg1_id).filter(Boolean) as string[];
  const legs = legIds.length ? (await supabaseAdmin.from("dex_swaps").select("id, swap_txid, approve_txid, status, updated_at").in("id", legIds)).data ?? [] : [];
  const preIds = (data ?? []).map((r) => r.pre_send_id).filter(Boolean) as string[];
  const pres = preIds.length ? (await supabaseAdmin.from("swap_sends").select("id, txid, status, protocol").in("id", preIds)).data ?? [] : [];
  return (data ?? []).map((r) => ({
    id: r.id, direction: r.direction, status: r.status, coin: coinOf(r), label: r.direction === "sell" ? (r.status === "approved" || r.status === "unwrapping" ? "Wrapping native coin" : r.status === "leg1" ? "Selling wrapped coin to TSD" : wrappedChainLabel(r.status, coinOf(r))) : (r.status === "pre" ? `${symIn(r)} → ETH` : wrappedChainLabel(r.status, coinOf(r)).replace(/^TSD →/, `${r.pre_coin ? "ETH" : inSymbol(r.token_in)} →`)), terminal: isWrappedTerminal(r.status), error: r.error, created_at: r.created_at,
    symbol_in: r.direction === "sell" ? r.coin : symIn(r), symbol_out: r.direction === "sell" ? "TSD" : r.coin, preCoin: r.pre_coin ? preSymbol(r.pre_coin) : null, preTx: pres.find((p) => p.id === r.pre_send_id)?.txid ?? null, preStatus: pres.find((p) => p.id === r.pre_send_id)?.status ?? null, preProtocol: pres.find((p) => p.id === r.pre_send_id)?.protocol ?? null, amount_in: Number(r.amount_in), shown_out: Number(r.shown_out), amount_out: r.amount_out == null ? null : Number(r.amount_out),
    poolTx: legs.find((l) => l.id === r.leg1_id)?.swap_txid ?? null, approveTx: legs.find((l) => l.id === r.leg1_id)?.approve_txid ?? null, legStatus: legs.find((l) => l.id === r.leg1_id)?.status ?? null, bridgeOrder: r.bridge_order_id, sendTx: r.send_txid, payoutTx: r.payout_txid,
  }));
}
