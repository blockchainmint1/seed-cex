/**
 * TSD routes — server orchestrator. See tsd-route.ts for the shape and the rules.
 *
 * Every step is resumable and runs at most once:
 *  - a worker claims the route row (working_until compare-and-set) before acting;
 *  - every transaction id is stored before broadcast, and a step with a stored id is
 *    never signed again — it is only checked;
 *  - TSD Bridge answers are validated (payout = member's own pocket, amount, fee) before
 *    any coin is sent to the bridge;
 *  - the swap leg (THORChain or Maya, whichever quoted best; the other is the fallback
 *    when the chosen one can't take it) goes through sendSwapFromPocket (fresh quote,
 *    two-server vault checks, reserve_swap_send caps), with drift allowed only up to legTolerance.
 * The cron job (/api/public/jobs/tsd-routes) and the Swap page both call advanceRoute.
 */
import { maybeBroadcast } from "@/lib/broadcast-rules";
import { requireEthereumMinimum } from "@/lib/swap/minimum";
import { quoteFailures } from "@/lib/swap/quote-failures";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Database } from "@/integrations/supabase/types";
import { PROTOCOL_LABEL, swapCoin, type Protocol, type SwapCoin } from "./assets";
import { paidOut } from "./paid-out";
import { canCloseArtifactFreeFailedChild, stopBeforeLegProblem } from "./tsd-recovery";
import { approvedTsdLegOutput, observedTsdNextStage, tsdStepNeedsAuthorization } from "./tsd-approval";
import { gasWalletConfigured } from "./gas.server";
import { toBaseUnits } from "./safety";
import { landsOutsideHmeWallet, receivePocket, requoteOk, sendSource, swapEvmNetwork, swapLimitsFor } from "./send-rules";
import {
  afterBridgeFee, BRIDGE_USDC_CONTRACT, concurrentRouteBlocker, usdcOwedToOthers, BRIDGE_USDC_ID, bridgeProgress, gasNeedWei, gasPreflight, isTerminal, legPriceOk, mintOrderProblem,
  GAS_SWAP_LEG, GAS_USDC_TRANSFER, legProtocols, pickLeg, redeemOrderProblem, routeBlocker, routeGasUnits, TSD_ROUTE, tsdRouteStartPause, type RouteDirection, type RouteStage,
  anySendSource,
} from "./tsd-route";

type Row = Database["public"]["Tables"]["tsd_routes"]["Row"];
type Patch = Database["public"]["Tables"]["tsd_routes"]["Update"];

const ETH = "ethereum" as const;
/** Rough TSD Bridge leg time: TEXITcoin confirmation + Ethereum release (estimate, not a promise). */
const BRIDGE_SECONDS = 15 * 60;

const usdc = () => swapCoin(BRIDGE_USDC_ID)!;
const fmt = (n: number, d = 6) => Number(n.toFixed(d)).toString();
const clean = (m: string) => m.replace(/^.*?ERROR:\s*/i, "").trim();

/**
 * What this route's Ethereum leg will cost, and what the pocket holds toward it.
 * Pass no address for a public quote (price only, no balance).
 */
async function gasState(evmAddress: string | null, units: bigint): Promise<{ needWei: bigint; haveWei: bigint | null; priceUsd: number | null }> {
  if (units === 0n) return { needWei: 0n, haveWei: null, priceUsd: null };
  const { evmRpc, suggestFees } = await import("@/lib/evm.server");
  const { ethPriceUsd } = await import("./gas.server");
  const [fees, balHex, priceUsd] = await Promise.all([
    suggestFees(ETH),
    evmAddress ? evmRpc<string>(ETH, "eth_getBalance", [evmAddress, "latest"]) : Promise.resolve(null),
    ethPriceUsd(),
  ]);
  if (!fees) return { needWei: 0n, haveWei: balHex ? BigInt(balHex) : null, priceUsd };
  return { needWei: gasNeedWei(units, fees.maxFeePerGas), haveWei: balHex ? BigInt(balHex) : null, priceUsd };
}

/* ---------------------------------- quote ---------------------------------- */

export type TsdRouteQuote = {
  direction: RouteDirection;
  coin: string;
  ok: boolean;
  error: string | null;
  /** Display-only refusals from every eligible swap network; no vault or send details. */
  networkErrors: string[];
  amountIn: number;
  /** USDC that passes through the member's EVM pocket. */
  usdc: number;
  /** What lands in the member's pocket at the end (coin for buy, TSD for sell). */
  out: number;
  outUsd: number | null;
  minOut: number | null;
  amountUsd: number | null;
  bridgeFeeBps: number;
  swapFeeUsd: number | null;
  seconds: number | null;
  /** Seeds' gas wallet is set up, so members need no ETH for the Ethereum network fee. */
  gasCovered: boolean;
  /** ETH the route's Ethereum leg will cost, and what it is worth, when the member pays it. */
  gasEth: number | null;
  gasUsd: number | null;
  /** Swap network for the coin leg (null for TSD <-> USDC, which is the bridge alone). */
  protocol: Protocol | null;
  /** What the other network offered, for comparison (same units as out / usdc). */
  alt: { protocol: Protocol; out: number } | null;
};

/** Quote the coin leg on every network that can carry it; best first. */
async function legQuotes(direction: RouteDirection, coin: SwapCoin, units: bigint) {
  const { protocolQuote } = await import("./router.server");
  const ps = legProtocols(direction, coin, usdc());
  const from = direction === "buy" ? usdc() : coin;
  const to = direction === "buy" ? coin : usdc();
  const all = await Promise.all(ps.map(async (p) => ({ p, ...(await protocolQuote(p, from, to, units, null)) })));
  const best = pickLeg(all.map((x) => ({ protocol: x.p, ok: x.route.ok, expectedOut: x.route.expectedOut, x })));
  const alt = best ? all.find((x) => x.p !== best.protocol && x.route.ok) : undefined;
  const networkErrors = quoteFailures({ routes: all.filter((x) => !x.route.ok).map((x) => ({
    error: `${PROTOCOL_LABEL[x.p]}: ${x.route.error ?? x.route.blockedReason ?? "No price returned for this pair."}`,
  })) });
  return { best: best?.x ?? null, alt: alt ? { protocol: alt.p, out: alt.route.expectedOut } : null, networkErrors };
}

export async function quoteTsdRoute(direction: RouteDirection, coin: SwapCoin, amountStr: string): Promise<TsdRouteQuote> {
  const amount = Number(amountStr);
  const base: TsdRouteQuote = {
    direction, coin: coin.id, ok: false, error: null, networkErrors: [], amountIn: amount, usdc: 0, out: 0, outUsd: null, minOut: null,
    amountUsd: null, bridgeFeeBps: 0, swapFeeUsd: null, seconds: null, gasCovered: false, gasEth: null, gasUsd: null,
    protocol: null, alt: null,
  };
  if (!(amount > 0) || toBaseUnits(amountStr) == null) return { ...base, error: "Enter an amount with at most 8 decimal places." };
  const { bridgeSettings, tsdBridgeConfigured } = await import("./tsd-bridge.server");
  if (!tsdBridgeConfigured()) return { ...base, error: "TSD Bridge isn't connected." };
  const [s, gasCovered] = await Promise.all([bridgeSettings(), gasWalletConfigured()]);
  base.gasCovered = gasCovered;
  const gas = await gasState(null, routeGasUnits(direction, coin));
  base.gasEth = gas.needWei > 0n ? Number(gas.needWei) / 1e18 : null;
  base.gasUsd = gas.needWei > 0n && gas.priceUsd != null ? (Number(gas.needWei) / 1e18) * gas.priceUsd : null;
  if (!s.live) return { ...base, error: "TSD Bridge is paused right now." };

  if (direction === "buy") {
    if (amount < s.minAmount) return { ...base, error: `TSD Bridge's minimum is ${s.minAmount} TSD.` };
    if (s.maxAmount && amount > s.maxAmount) return { ...base, error: `TSD Bridge's maximum is ${s.maxAmount} TSD.` };
    const usdcOut = afterBridgeFee(amount, s.redeemFeeBps);
    const q = { ...base, bridgeFeeBps: s.redeemFeeBps, usdc: usdcOut, amountUsd: amount };
    if (coin.id === BRIDGE_USDC_ID) return { ...q, ok: true, out: usdcOut, outUsd: usdcOut, minOut: usdcOut, swapFeeUsd: 0, seconds: BRIDGE_SECONDS };
    const units = toBaseUnits(fmt(usdcOut));
    const { best, alt, networkErrors } = await legQuotes("buy", coin, units!);
    if (!best) return { ...q, networkErrors, error: networkErrors.join(" ") || "No swap network has a route right now." };
    const route = best.route;
    return {
      ...q, ok: true, out: route.expectedOut, outUsd: route.expectedOutUsd, minOut: route.minOut, swapFeeUsd: route.fees.totalUsd,
      seconds: BRIDGE_SECONDS + (route.seconds ?? 0), protocol: best.p, alt,
    };
  }

  // sell: coin -> USDC (THORChain) -> TSD (bridge)
  const q = { ...base, bridgeFeeBps: s.mintFeeBps };
  let usdcIn = amount;
  let swapFeeUsd: number | null = 0;
  let seconds = BRIDGE_SECONDS;
  let amountUsd: number | null = amount;
  let protocol: Protocol | null = null;
  let alt: TsdRouteQuote["alt"] = null;
  if (coin.id !== BRIDGE_USDC_ID) {
    const legs = await legQuotes("sell", coin, toBaseUnits(amountStr)!);
    if (!legs.best) return { ...q, networkErrors: legs.networkErrors, error: legs.networkErrors.join(" ") || "No swap network has a route right now." };
    const { route, inputUsd } = legs.best;
    usdcIn = route.expectedOut;
    swapFeeUsd = route.fees.totalUsd;
    seconds += route.seconds ?? 0;
    amountUsd = inputUsd;
    protocol = legs.best.p;
    alt = legs.alt ? { protocol: legs.alt.protocol, out: afterBridgeFee(legs.alt.out, s.mintFeeBps) } : null;
  }
  if (usdcIn < s.minAmount) return { ...q, amountUsd, error: `That's about ${fmt(usdcIn, 2)} USDC — under TSD Bridge's ${s.minAmount} minimum.` };
  const tsd = afterBridgeFee(usdcIn, s.mintFeeBps);
  return { ...q, ok: true, usdc: usdcIn, out: tsd, outUsd: tsd, minOut: null, amountUsd, swapFeeUsd, seconds, protocol, alt };
}

/* ---------------------------------- start ---------------------------------- */

export type StartRouteInput = { direction: RouteDirection; coin: string; amount: string; shownOut: number };

/** Audit C2: the free-coins check and the hold it leads to run one at a time per member. */
export async function startTsdRoute(userId: string, isAdmin: boolean, input: StartRouteInput, opts: { waitForFirstSend?: boolean; parentId?: string; aiMoveId?: string; dexSwapId?: string } = {}) {
  // RO1: direct routes are open to members with the ordinary non-tester dollar caps.
  // Compound, pool, wrapped, HYPE and AI starts remain refused before locks or keys.
  const pause = tsdRouteStartPause(isAdmin, Boolean(opts.parentId || opts.aiMoveId || opts.dexSwapId));
  if (pause) throw new Error(pause);
  // Compound routes prove their exact consumed parent consent in reserve_tsd_route;
  // AI routes prove the explicitly approved plan day in reserve_ai_tsd_route.
  const { withPocketSpendLock } = await import("@/lib/set-asides.server");
  return withPocketSpendLock(userId, () => startTsdRouteUnlocked(userId, isAdmin, input, opts));
}

async function startTsdRouteUnlocked(userId: string, isAdmin: boolean, input: StartRouteInput, opts: { waitForFirstSend?: boolean; parentId?: string; aiMoveId?: string; dexSwapId?: string } = {}) {
  const coin = swapCoin(input.coin);
  if (!coin) throw new Error("Pick a coin.");
  const { loadLink } = await import("./send.server");
  const link = await loadLink(userId);
  const linkLike = link ? { mode: link.mode, hasKey: link.hasKey, pockets: link.pockets as string[] } : null;
  const approvedAi = Boolean(opts.aiMoveId) && (await (await import("@/lib/ai/ai.server")).aiSettings()).executionEnabled;
  const early = routeBlocker({ direction: input.direction, coin, link: linkLike, isAdmin, approvedAi, amountUsd: 0, tsdAmount: null });
  if (early) throw new Error(early);

  const q = await quoteTsdRoute(input.direction, coin, input.amount);
  if (!q.ok) throw new Error(q.error ?? "No route right now.");
  if (opts.dexSwapId) {
    // Internal bridge step of an already-approved pool swap, never a browser flag.
    const { data: parent, error } = await supabaseAdmin.from("dex_swaps").select("id, link_id, tsd_side, status, approval_id, wrapped_chain_id")
      .eq("id", opts.dexSwapId).eq("user_id", userId).maybeSingle();
    if (error || !parent || parent.link_id !== link?.id || parent.tsd_side !== input.direction || input.coin !== "USDC"
      || !(parent.approval_id || parent.wrapped_chain_id)
      || parent.status !== (input.direction === "buy" ? "approved" : "swapping")) {
      throw new Error("This bridge step has no matching approved pool swap. Nothing was sent.");
    }
  } else if (!opts.parentId) requireEthereumMinimum(true, q.amountUsd);
  const blocker = routeBlocker({
    direction: input.direction, coin, link: linkLike, isAdmin, approvedAi, amountUsd: q.amountUsd,
    tsdAmount: input.direction === "buy" ? q.amountIn : q.out,
  });
  if (blocker) throw new Error(blocker);
  // AI approves a fixed input budget, not an earlier UI quote. Its single fresh quote
  // is saved atomically against the approved move below; ordinary swaps keep drift protection.
  if (!opts.aiMoveId && !requoteOk(input.shownOut, q.out)) {
    throw new Error(`The price moved more than 1% since you looked (now ${q.out}). Check the new quote and try again.`);
  }

  const txc = link!.addresses.TXC!;
  const evm = link!.addresses.EVM!;
  const coinPocket = input.direction === "buy" ? receivePocket(coin) : anySendSource(coin)?.pocket;
  const coinAddress = coin.id === BRIDGE_USDC_ID ? evm : link!.addresses[coinPocket!]!;

  // The Ethereum fee is paid from the member's own pocket unless Seeds' gas wallet covers it:
  // say so before any coin leaves, instead of after the TSD is already with TSD Bridge.
  const gasUnits = routeGasUnits(input.direction, coin);
  let feeEthHold = 0;
  if (gasUnits > 0n) {
    const g = await gasState(evm, gasUnits);
    const covered = await gasWalletConfigured();
    const nativeInput = input.direction === "sell" && coin.asset === "ETH.ETH" ? BigInt(Math.round(q.amountIn*1e8))*10n**10n : 0n;
    const reason = gasPreflight({ needWei: g.needWei+nativeInput, haveWei: g.haveWei, coveredBySeeds: covered });
    if (reason) throw new Error(reason);
    feeEthHold = covered ? 0 : Number(g.needWei) / 1e18;
    const { assertTsdCoinAvailable } = await import("./tsd-holds.server");
    await assertTsdCoinAvailable(userId,"ETH.ETH",g.haveWei===null ? null : Number(g.haveWei)/1e18,Number(g.needWei+nativeInput)/1e18);
  }

  {
    const why = concurrentRouteBlocker(await openRoutesOf(userId));
    if (why) throw new Error(why);
  }

  if (input.direction === "buy") {
    const [bal, locked] = await freeTsd(userId, txc);
    if (bal == null) throw new Error("Couldn't read your TSD balance. Try again in a minute.");
    if (bal - locked < q.amountIn) {
      if (opts.aiMoveId) throw new Error(`Your plan wants to buy ${fmt(q.amountIn)} TSD of ${coin.symbol}, but your trading pocket only has ${fmt(Math.max(0, bal - locked))} TSD free. Deposit more TSD, then request a retry or wait for the next daily check.`);
      throw new Error(locked > 0
        ? `You have ${fmt(bal, 2)} TSD, but ${fmt(locked, 2)} is set aside for your open orders and trades. Free to swap: ${fmt(Math.max(0, bal - locked), 2)} TSD. Cancel an order on the Activity page to free more.`
        : `Your trading pocket has ${fmt(bal, 2)} TSD.`);
    }
  }

  if (input.direction === "sell") {
    const { assertTsdSwapInput } = await import("./send.server");
    await assertTsdSwapInput(userId,coin,coinAddress,q.amountIn);
    const { legForSwapAsset } = await import("@/lib/set-asides");
    const held = legForSwapAsset(coin.asset);
    if (held) {
      const { pocketSpendProblem } = await import("@/lib/set-asides.server");
      const why = await pocketSpendProblem(userId, held, q.amountIn, { address: coinAddress, network: swapEvmNetwork(coin) });
      if (why) throw new Error(why);
    }
  }

  if (!opts.parentId) { const { assertSwapLaneFree, coinLane } = await import("@/lib/swap/lanes.server"); const lanes = await import("@/lib/swap/lanes"); void coinLane; await assertSwapLaneFree(userId, { kind: "tsd", lanes: [lanes.assetLane(coin.asset)].filter((x): x is string => !!x), passes: lanes.TSD_PASSES }); }
  const args = {
    _user_id: userId, _link_id: link!.id, _direction: input.direction, _coin: coin.id, _coin_asset: coin.asset,
    _amount_in: q.amountIn, _amount_usd: Math.round((q.amountUsd ?? 0) * 100) / 100, _shown_usdc: q.usdc, _shown_out: q.out,
    _bridge_fee_bps: q.bridgeFeeBps, _txc_address: txc, _evm_address: evm, _coin_address: coinAddress,
    _per_swap_max_usd: swapLimitsFor(isAdmin).perSwapUsd, _daily_max_usd: swapLimitsFor(isAdmin).dailyUsd, _protocol: q.protocol ?? "thorchain",
    ...((opts.parentId ?? opts.dexSwapId) ? { _parent_id: opts.parentId ?? opts.dexSwapId! } : {}),
  };
  const { MAX_SEND_FEE } = await import("@/lib/utxo/fee-cap");
  const feeTxc = input.direction === "buy" ? MAX_SEND_FEE.txc : 0;
  const { observeAssetCapacity, abortObservedCapacity } = await import("@/lib/capacity.server");
  const observed = await observeAssetCapacity(userId,[
    {
      phase:"input",asset:input.direction === "buy" ? "TSD" : coin.asset,
      address:input.direction === "buy" ? txc : coinAddress,amount:q.amountIn,
      readBalance:async()=>{
        if (input.direction === "sell") {
          const { readSwapInputBalance } = await import("./send.server");
          return readSwapInputBalance(coin,coinAddress);
        }
        const { fetchOmniBalance } = await import("@/lib/omni.server");
        const b = await fetchOmniBalance(txc);
        return b.online ? b.balance : null;
      },
    },
    ...(feeEthHold>0 ? [{
      phase:"fee_eth",asset:"ETH.ETH",address:evm,amount:feeEthHold,
      readBalance:async()=>{
        const { evmRpc } = await import("@/lib/evm.server");
        const hex = await evmRpc<string>(ETH,"eth_getBalance",[evm,"latest"]);
        return hex ? Number(BigInt(hex))/1e18 : null;
      },
    }] : []),
    ...(feeTxc>0 ? [{
      phase:"fee_txc",asset:"TXC",address:txc,amount:feeTxc,
      readBalance:async()=>{
        const { loadUtxosFor } = await import("@/lib/utxo/io.server");
        const utxos = await loadUtxosFor("txc",txc).catch(()=>null);
        return utxos ? utxos.reduce((sum,u)=>sum+u.amount,0) : null;
      },
    }] : []),
  ]);
  const { data: id, error } = await supabaseAdmin.rpc("reserve_tsd_with_holds", {
    _args: args, _fee_eth: feeEthHold, _fee_txc: feeTxc, _capacity: observed,
    ...(opts.aiMoveId ? { _ai_move: opts.aiMoveId } : {}),
  });
  if (error || !id) {
    await abortObservedCapacity(userId,observed);
    throw new Error(clean(error?.message ?? "Could not start this swap."));
  }
  if (!opts.parentId && !opts.aiMoveId && !opts.dexSwapId) {
    const { requestTsdOwnerApproval } = await import("./tsd-approval.server");
    try {
      await requestTsdOwnerApproval(id as string, userId);
    } catch (e) {
      const { cancelApprovals } = await import("@/lib/pocket-send/approvals.server");
      await cancelApprovals({ purpose: "swap_out", refId: id as string, userId }, "TSD approval request could not be attached. Nothing was sent.");
      await save(id as string, move("failed", { error: "Owner approval could not be requested. Nothing was sent." }));
      throw e;
    }
  }
  // Answer while the route waits for its owner. The decision callback and minute job
  // advance it; the browser's start call never signs or broadcasts a payment.
  const { data: row } = await supabaseAdmin.from("tsd_routes").select("id, stage, error").eq("id", id as string).single();
  return row;
}

/**
 * What this swap's Ethereum fee will cost the member, and whether their pocket can pay it.
 * Nulls mean nothing to report: no Ethereum leg, or Seeds' gas wallet covers the fee.
 */
export async function gasCheck(userId: string, direction: RouteDirection, coin: SwapCoin) {
  const units = routeGasUnits(direction, coin);
  const covered = await gasWalletConfigured();
  const none = { covered, needEth: null as number | null, haveEth: null as number | null, shortEth: null as number | null, shortUsd: null as number | null };
  if (units === 0n || covered) return none;
  const { loadLink } = await import("./send.server");
  const link = await loadLink(userId);
  const g = await gasState(link?.addresses.EVM ?? null, units);
  const short = g.haveWei != null && g.needWei > g.haveWei ? g.needWei - g.haveWei : null;
  return {
    covered,
    needEth: g.needWei > 0n ? Number(g.needWei) / 1e18 : null,
    haveEth: g.haveWei != null ? Number(g.haveWei) / 1e18 : null,
    shortEth: short != null ? Number(short) / 1e18 : null,
    shortUsd: short != null && g.priceUsd != null ? (Number(short) / 1e18) * g.priceUsd : null,
  };
}

/** TSD free to spend in the member's TXC pocket (balance minus P2P set-asides), or null when unreadable. */
export async function freeTsdFor(userId: string, txcAddress: string, exceptTsdRouteId?: string, exceptP2pTradeId?: string): Promise<number | null> {
  const [bal, locked] = await freeTsd(userId, txcAddress, exceptTsdRouteId, exceptP2pTradeId);
  return bal == null ? null : Math.max(0, bal - locked);
}

/** TSD in the member's TXC pocket and how much of it is set aside (P2P sales, open orders, trades being paid). */
async function freeTsd(userId: string, txcAddress: string, exceptTsdRouteId?: string, exceptP2pTradeId?: string): Promise<[number | null, number]> {
  const { fetchOmniBalance } = await import("@/lib/omni.server");
  const { setAsideFor } = await import("@/lib/set-asides.server");
  const [b, held] = await Promise.all([fetchOmniBalance(txcAddress), setAsideFor(userId, "tsd", { exceptTsdRouteId, exceptP2pTradeId }).catch(() => null)]);
  // Unreadable set-asides: report the balance as unreadable so nothing is sent.
  if (!b.online || !held) return [null, 0];
  const inFlight = await tsdInFlight(userId);
  return inFlight == null ? [null, 0] : [b.balance, held.total + inFlight];
}

/** QA-0009: TSD another open swap already sent whose transfer isn't in a block yet still shows in the balance. */
async function tsdInFlight(userId: string): Promise<number | null> {
  const { data, error } = await supabaseAdmin.from("tsd_routes").select("amount_in, tsd_txid")
    .eq("user_id", userId).eq("approval_origin", "legacy").eq("direction", "buy").not("tsd_txid", "is", null)
    // Audit LN5: any open stage once the TSD txid is recorded (closes the gap before "bridging" is written).
    .not("stage", "in", "(done,refunded,kept_usdc,failed)");
  if (error) return null;
  const { fetchOmniTx } = await import("@/lib/omni.server");
  let sum = 0;
  for (const r of data ?? []) {
    const t = await fetchOmniTx(r.tsd_txid!).catch(() => null);
    if (!t || !((t.confirmations ?? 0) >= 1)) sum += Number(r.amount_in);
  }
  return sum;
}

/** Other open swaps of this member (for the several-at-once rules in tsd-route.ts). */
async function openRoutesOf(userId: string) {
  const { data, error } = await supabaseAdmin.from("tsd_routes")
    .select("id, direction, stage, resume_stage, amount_in, usdc_amount, tsd_txid, usdc_txid, swap_send_id")
    .eq("user_id", userId).not("stage", "in", "(done,refunded,kept_usdc,failed)");
  if (error) throw new Error("Couldn't check your other swaps. Nothing was sent.");
  return data ?? [];
}

/* --------------------------------- advance --------------------------------- */

async function claim(id: string): Promise<Row | null> {
  const now = new Date();
  const until = new Date(now.getTime() + 90_000).toISOString();
  const { data } = await supabaseAdmin
    .from("tsd_routes")
    .update({ working_until: until })
    .eq("id", id)
    .not("stage", "in", "(done,refunded,kept_usdc,failed)")
    .or(`working_until.is.null,working_until.lt.${now.toISOString()}`)
    .select("*")
    .maybeSingle();
  const row = (data as Row | null) ?? null;
  if (!row) return null;
  // QA-0009: one step at a time per member, so two swaps never sign from the same pocket at once.
  const { data: busy, error } = await supabaseAdmin.from("tsd_routes").select("id").eq("user_id", row.user_id).neq("id", id)
    .gt("working_until", now.toISOString()).limit(1);
  if (error || (busy ?? []).length) {
    await supabaseAdmin.from("tsd_routes").update({ working_until: null }).eq("id", id).eq("working_until", until);
    return null;
  }
  return row;
}

async function save(id: string, patch: Patch, lease?: string | null) {
  let query = supabaseAdmin
    .from("tsd_routes")
    .update({ ...patch, updated_at: new Date().toISOString(), checked_at: new Date().toISOString() })
    .eq("id", id);
  if (lease) query = query.eq("working_until", lease).gt("working_until", new Date().toISOString());
  const { data, error } = await query.select("id");
  if (error) throw new Error(`Could not record the swap: ${error.message}`);
  if (!data?.length) throw new Error("This TSD step is now owned by another worker. Nothing more will be sent.");
  const { reconcileTsdRouteCapacity } = await import("./tsd-holds.server");
  await reconcileTsdRouteCapacity(id);
}

const move = (stage: RouteStage, extra: Patch = {}): Patch => ({ stage, step_at: new Date().toISOString(), error: null, ...extra });

async function notify(r: Row, text: string) {
  try {
    const { notifyUser } = await import("@/lib/telegram.server");
    await notifyUser(r.user_id, "notify_settlement", text);
  } catch (e) {
    console.error("tsd route alert failed", e);
  }
}

/**
 * The pocket key for this route's next step. A same-pocket re-link (HME Wallet adding coins)
 * replaces the link record but not the pocket, so the route carries on with the new record
 * as long as every address it uses is still the same (audit 2026-11-19 carry-over). A revoke stops it.
 */
async function ciphertextFor(r: Row): Promise<{ id: string; ciphertext: string | null }> {
  const { data } = await supabaseAdmin.from("hme_links").select("key_ciphertext, status, revoked_by, account").eq("id", r.link_id!).maybeSingle();
  if (data?.status === "active") return { id: r.link_id!, ciphertext: data.key_ciphertext };
  if (data && data.revoked_by === "replaced") {
    const { loadLink } = await import("./send.server");
    const now = await loadLink(r.user_id);
    const addrs = now ? Object.values(now.addresses) : [];
    if (now && now.hasKey && now.account === data.account && now.addresses.TXC === r.txc_address && now.addresses.EVM === r.evm_address && addrs.includes(r.coin_address)) {
      return { id: now.id, ciphertext: now.ciphertext };
    }
  }
  throw new Error("Your trading pocket was unlinked, so Seeds stopped this swap.");
}

const minutesSince = (iso: string) => (Date.now() - Date.parse(iso)) / 60_000;

async function usdcBalance(address: string): Promise<number | null> {
  const { fetchTokenBalance } = await import("@/lib/evm.server");
  return fetchTokenBalance(ETH, BRIDGE_USDC_CONTRACT, address, 6);
}

const legProtocol = (r: Pick<Row, "protocol">): Protocol => (r.protocol === "maya" ? "maya" : "thorchain");

/**
 * The swap leg, from USDC (buy) or from the coin (sell). Tries the network chosen at
 * the quote first; if that network can't take the swap right now (paused, no route,
 * a pre-send check failed — nothing reserved or sent), the other one is tried with
 * the same price reference and limits.
 */
/**
 * A swap leg this route already reserved (tagged with the route's id by reserve_swap_send).
 * A crash between broadcast and saving swap_send_id must never send the leg twice.
 */
async function legSent(r: Row): Promise<{ id: string; protocol: Protocol } | null> {
  const { data, error } = await supabaseAdmin.from("swap_sends").select("id, protocol")
    .eq("user_id", r.user_id).eq("parent_id", r.id).order("created_at", { ascending: false }).limit(1);
  if (error) throw new Error("Could not check the TSD route's earlier payment. Nothing more was sent.");
  const s = data?.[0];
  return s ? { id: s.id, protocol: s.protocol === "maya" ? "maya" : "thorchain" } : null;
}

async function sendLeg(r: Row, coin: SwapCoin): Promise<Patch> {
  const { requireTsdRouteAuthorization } = await import("./tsd-approval.server");
  await requireTsdRouteAuthorization(r.id, r.user_id);
  const earlier = await legSent(r);
  if (earlier) return move("swap_sent", { swap_send_id: earlier.id, protocol: earlier.protocol });
  const { sendSwapFromPocket, PriceMovedError, RouteUnavailableError } = await import("./send.server");
  const buy = r.direction === "buy";
  const amountIn = buy ? Number(r.usdc_amount) : Number(r.amount_in);
  const shownOut = approvedTsdLegOutput(r, amountIn);
  const chosen = legProtocol(r);
  const order = [chosen, ...legProtocols(r.direction as RouteDirection, coin, usdc()).filter((p) => p !== chosen)];
  let lastUnavailable: Error | null = null;
  for (const protocol of order) {
    try {
      const sent = await sendSwapFromPocket(r.user_id, false, {
        from: buy ? BRIDGE_USDC_ID : coin.id, to: buy ? coin.id : BRIDGE_USDC_ID,
        amount: fmt(amountIn, buy ? 6 : 8), destination: buy ? r.coin_address : r.evm_address, shownOut, protocol,
      }, { routeId: r.id, tolerance: TSD_ROUTE.legTolerance });
      if (sent.needsApproval) throw new Error("A TSD swap pays only your own pocket. Nothing was sent.");
      return move("swap_sent", { swap_send_id: sent.id, protocol });
    } catch (e) {
      if (e instanceof PriceMovedError) {
        const fresh = e.freshOut; // coin (buy) or USDC (sell)
        // One revised price per route. A second change stops rather than silently
        // widening what the owner accepted; no signed evidence is ever replaced.
        if (r.fresh_out != null) {
          return move(buy ? "kept_usdc" : "failed", { error: `The price moved again after the revised approval. ${buy ? "Your USDC remains in your EVM pocket." : "No further payment was sent."}` });
        }
        void notify(r, `Seeds paused your TSD swap: the price moved more than ${TSD_ROUTE.legTolerance * 100}%. Open Seeds → Swap to approve the new price${buy ? " or keep the USDC" : ""}.`);
        return move("needs_ok", { fresh_out: fresh, resume_stage: "swapping" });
      }
      if (e instanceof RouteUnavailableError) {
        lastUnavailable = e;
        continue;
      }
      // Might have reached the network: follow it if it was recorded, never send again.
      const after = await legSent(r);
      if (after) return move("swap_sent", { swap_send_id: after.id, protocol: after.protocol });
      throw e;
    }
  }
  throw lastUnavailable ?? new Error("No swap network can take this swap right now.");
}

/** Run one step of a route. Returns true if the stage changed (the caller may step again). */
const STOP = new Set(["failed", "kept_mid", "kept_usdc"]);
async function step(r: Row): Promise<boolean> {
  const coin = swapCoin(r.coin)!;
  const direct = coin.id === BRIDGE_USDC_ID;
  const stage = r.stage as RouteStage;
  const go = async (patch: Patch) => {
    // Bobby's mirror rule: a buyer always gets USDC. Never turn a conversion stall
    // into a terminal refund/kept-USDC outcome or release the P2P reservation.
    if (patch.stage) {
      const { mirrorHoldsTerminal } = await import("@/lib/p2p-mirror");
      if (mirrorHoldsTerminal(r.approval_origin, patch.stage)) {
      const { stage: _held, ...waiting } = patch;
      const { mirrorWaitError, mirrorHoldAlertDue } = await import("@/lib/p2p-mirror");
      const heldAs = String(patch.stage);
      patch = { ...waiting, error: mirrorWaitError(patch.error) };
      // Audit MR1: the team hears about a held mirror conversion once, not on every check.
      if (mirrorHoldAlertDue(r.error, String(patch.error))) {
        void import("@/lib/alerts.server").then((m) => m.alertAdmins(`⚠️ <b>Mirror conversion held</b>\nP2P trade ${String(r.parent_id).slice(0, 8)}: the TSD → USDC conversion ended as "${heldAs}" at TSD Bridge. The buyer has paid and is waiting for USDC. If the bridge refunded the TSD, restart the conversion from the trade page.`)).catch(() => undefined);
      }
      }
    }
    await save(r.id, patch, r.working_until);
    const changed = patch.stage !== undefined && patch.stage !== stage;
    if (changed && !r.parent_id && STOP.has(String(patch.stage))) void import("@/lib/swap/stop-alert.server").then((m) => m.alertSwapStopped({ userId: r.user_id, id: r.id, what: `${r.amount_in} TSD ${r.direction === "buy" ? "→" : "←"} ${coin.symbol}`, was: String(stage), now: String(patch.stage), why: patch.error }));
    return changed;
  };

  if (stage === "reserved" && !r.authorized_at) {
    const { authorizeTsdRoute } = await import("./tsd-approval.server");
    if (!(await authorizeTsdRoute(r.id, r.user_id))) {
      if (!r.approval_id) return go({ error: "Waiting for owner approval. Nothing was sent." });
      const { data: ap, error } = await supabaseAdmin.from("send_approvals").select("status, expires_at").eq("id", r.approval_id).eq("user_id", r.user_id).single();
      if (error || !ap) throw new Error("Could not read the TSD approval. Nothing was sent.");
      if (["declined", "cancelled", "expired"].includes(ap.status) || Date.parse(ap.expires_at) <= Date.now()) {
        return go(move("failed", { error: "Owner approval ended or was declined. Nothing was sent." }));
      }
      return go({ error: "Waiting for owner approval. Nothing was sent." });
    }
    // Reclaim the fresh authorized row rather than act on stale approval state.
    return true;
  }
  if (stage === "needs_ok") {
    // Historical rows never inherit consent. A live route may resume only by
    // consuming the separate approval for its exact revised price.
    if (!r.authorized_at || !r.approved_fresh_out) return go({});
    const { authorizeTsdRoute } = await import("./tsd-approval.server");
    if (await authorizeTsdRoute(r.id, r.user_id)) return true;
    const { data: ap, error } = await supabaseAdmin.from("send_approvals").select("status, expires_at").eq("id", r.revision_approval_id!).eq("user_id", r.user_id).maybeSingle();
    if (error) throw new Error("Could not read the revised-price approval. Nothing more was sent.");
    if (ap && (["declined", "cancelled", "expired"].includes(ap.status) || Date.parse(ap.expires_at) <= Date.now())) {
      return go(move(r.direction === "buy" ? "kept_usdc" : "failed", { error: `The revised price was not approved. ${r.direction === "buy" ? "Your USDC remains in your EVM pocket." : "No further payment was sent."}` }));
    }
    return go({ error: "Waiting for your approval of the revised price. Nothing more will be sent before it." });
  }
  if (tsdStepNeedsAuthorization(r)) {
    const { requireTsdRouteAuthorization } = await import("./tsd-approval.server");
    await requireTsdRouteAuthorization(r.id, r.user_id);
  }

  // ---------- shared: waiting for a Seeds gas top-up ----------
  if (stage === "gas_pending") {
    const { gasTopUpConfirmed } = await import("./gas.server");
    const s = await gasTopUpConfirmed(r.gas_txid!);
    if (s === "no") return go({});
    const confirmed = { gas_confirmed_at: r.gas_confirmed_at ?? new Date().toISOString() };
    const { tsdRoutePaymentAllowed } = await import("./tsd-approval.server");
    if (!(await tsdRoutePaymentAllowed(r.id, r.user_id))) {
      return go({ ...confirmed, error: "The gas top-up is confirmed and recorded. AI execution is off, so no further payment will be sent." });
    }
    return go(move((r.resume_stage as RouteStage) ?? "swapping", { ...confirmed, gas_txid: null, resume_stage: null }));
  }

  /** Make sure the EVM pocket can pay `units` of gas; returns a patch if we have to wait. */
  const gas = async (units: bigint): Promise<Patch | null> => {
    const { ensureGas } = await import("./gas.server");
    const g = await ensureGas({ routeId: r.id, userId: r.user_id, pocket: r.evm_address, gasUnits: units });
    if (g.kind === "ok") return null;
    if (g.kind === "pending") return move("gas_pending", { gas_txid: g.txid, resume_stage: stage });
    return { error: g.reason };
  };

  /** Stop before anything moves when the pocket can't pay the Ethereum fee and Seeds isn't covering it. */
  const preflight = async (): Promise<Patch | null> => {
    const units = routeGasUnits(r.direction as RouteDirection, coin);
    if (units === 0n) return null;
    const g = await gasState(r.evm_address, units);
    const nativeInput = r.direction === "sell" && coin.asset === "ETH.ETH" ? BigInt(Math.round(Number(r.amount_in)*1e8))*10n**10n : 0n;
    const reason = gasPreflight({ needWei: g.needWei+nativeInput, haveWei: g.haveWei, coveredBySeeds: await gasWalletConfigured() });
    const { assertTsdCoinAvailable } = await import("./tsd-holds.server");
    await assertTsdCoinAvailable(r.user_id,"ETH.ETH",g.haveWei===null ? null : Number(g.haveWei)/1e18,Number(g.needWei+nativeInput)/1e18,r.id);
    return reason ? move("failed", { error: reason }) : null;
  };

  if (r.direction === "buy") {
    switch (stage) {
      case "reserved": {
        const stop = await preflight();
        if (stop) return go(stop);
        const { createRedeemOrder } = await import("./tsd-bridge.server");
        const o = await createRedeemOrder({ amount: Number(r.amount_in), payout: r.evm_address, refund: r.txc_address, reference: r.id.slice(0, 8) });
        const problem = redeemOrderProblem(o, { payout: r.evm_address, amount: Number(r.amount_in), maxFeeBps: Math.min(TSD_ROUTE.maxBridgeFeeBps, r.bridge_fee_bps) });
        if (problem) return go(move("failed", { error: `${problem} Nothing was sent.`, bridge_order_id: o.id ?? null }));
        return go(move("sending_tsd", { bridge_order_id: o.id!, bridge_deposit: o.depositAddress ?? o.sendTo! }));
      }
      case "sending_tsd": {
        if (r.tsd_txid) {
          // Recorded before broadcast: only check it, never sign again.
          const { fetchOmniTx } = await import("@/lib/omni.server");
          const t = await fetchOmniTx(r.tsd_txid);
          if ((t.confirmations ?? 0) >= 1) return go(move("bridging", { input_final_at: r.input_final_at ?? new Date().toISOString() }));
          const { recoverTsdPayment } = await import("./tsd-recovery.server");
          await recoverTsdPayment(r, "tsd");
          if (minutesSince(r.step_at) > TSD_ROUTE.lostTxMinutes) return go({ error: "The signed TSD payment is not yet confirmed. Its original evidence is retained; the team must check before anything is released." });
          return go({});
        }
        const [bal, locked] = await freeTsd(r.user_id, r.txc_address, r.id, r.approval_origin === "p2p_mirror" ? (r.parent_id ?? undefined) : undefined);
        if (bal == null) return go({ error: "Couldn't read your TSD balance; retrying." });
        if (bal - locked < Number(r.amount_in)) return go(move("failed", { error: "Your free TSD balance dropped below the swap amount. Nothing was sent." }));
        const { pocketSpendProblem } = await import("@/lib/set-asides.server");
        const { MAX_SEND_FEE } = await import("@/lib/utxo/fee-cap");
        const feeProblem = await pocketSpendProblem(r.user_id,"txc",MAX_SEND_FEE.txc,{address:r.txc_address},{exceptTsdRouteId:r.id});
        if (feeProblem) return go({error:feeProblem});
        // The bridge order must still be open well past the time the TSD needs to confirm.
        {
          const { getBridgeOrder } = await import("./tsd-bridge.server");
          const o = await getBridgeOrder(r.bridge_order_id!);
          const left = o.expiresAt ? Date.parse(o.expiresAt) - Date.now() : Infinity;
          if (o.status !== "awaiting_deposit" || left < 10 * 60_000) return go(move("reserved", { bridge_order_id: null, bridge_deposit: null }));
        }
        const { withPocketKey, tellMember } = await import("./send.server");
        const { omniSimpleSend } = await import("@/lib/omni.server");
        const { bytesToHex } = await import("@noble/hashes/utils.js");
        const cipher = await ciphertextFor(r);
        let recorded = false;
        try {
          const sent = await withPocketKey(cipher, "TXC", r.txc_address, (priv) => omniSimpleSend({
            privateKeyHex: bytesToHex(priv), fromAddress: r.txc_address, toAddress: r.bridge_deposit!, amount: Number(r.amount_in),
            beforeSignedBroadcast: async (txid, raw) => {
              const { recordTsdPayment } = await import("./tsd-recovery.server");
              await recordTsdPayment(r, "tsd", txid, raw); recorded = true;
            },
          }));
          void tellMember(r.user_id, `TSD swap started: sent ${r.amount_in} TSD to TSD Bridge for ${coin.symbol}. Tx ${sent.txid}`, [
            `Sent ${r.amount_in} TSD from your trading pocket to TSD Bridge (order ${r.bridge_order_id})`,
            `TSD Bridge pays USDC to your own EVM pocket ${r.evm_address}, then ${PROTOCOL_LABEL[legProtocol(r)]} swaps it to ${coin.symbol}`,
            `Network transaction ${sent.txid}`,
          ]);
          return go(move("bridging", { tsd_txid: sent.txid }));
        } catch (e) {
          if (recorded) return go({ error: `Sent, waiting for the network to confirm (${e instanceof Error ? e.message : e}).` });
          const msg = e instanceof Error ? e.message : String(e);
          if (/holds no TXC|Insufficient TXC|miner fee/i.test(msg)) return go(move("failed", { error: `Sending TSD costs a small TXC network fee (about 0.002 TXC), and your Seeds trading pocket ${r.txc_address} doesn't have it. TXC elsewhere in your HME Wallet doesn't count: send about 0.01 TXC to that address (Account → Deposit → TXC), then try again. Nothing was sent.` }));
          throw e;
        }
      }
      case "bridging": {
        const { getBridgeOrder } = await import("./tsd-bridge.server");
        const o = await getBridgeOrder(r.bridge_order_id!);
        const p = bridgeProgress(o, "buy");
        if (p === "refunded") {
          if (r.approval_origin !== "p2p_mirror") void notify(r, `TSD Bridge returned your ${r.amount_in} TSD to your pocket. Tx ${o.refundTxid ?? "pending"}`);
          return go(move("refunded", { bridge_out_txid: o.refundTxid ?? null }));
        }
        if (p === "failed") {
          if (r.tsd_txid) {
            const { fetchOmniTx } = await import("@/lib/omni.server");
            const t = await fetchOmniTx(r.tsd_txid);
            // Our own node answered clearly: the TSD transfer is gone (double-spent from the wallet) or was rejected.
            if (t.found && (t.confirmations ?? 0) >= 1 && t.valid === false) {
              return go(move("failed", { input_final_at: r.input_final_at ?? new Date().toISOString(), error: "The network rejected this TSD payment in a final block. Nothing further will be sent." }));
            }
          }
          return go(move("failed", { error: `TSD Bridge reports this order ${o.status}${o.error ? ` (${o.error})` : ""}. Your TSD is with TSD Bridge; the team will sort it out with them.` }));
        }
        if (p === "waiting") {
          if (r.tsd_txid) {
            const { fetchOmniTx } = await import("@/lib/omni.server");
            const t = await fetchOmniTx(r.tsd_txid);
            if ((t.confirmations ?? 0) >= 1 && t.valid === false) {
              return go(move("failed", { input_final_at: r.input_final_at ?? new Date().toISOString(), error: `The TEXITcoin network rejected the TSD transfer (${t.invalidReason ?? "invalid"}). Your TSD didn't move.` }));
            }
          }
          return go({});
        }
        const paid = Number(o.payoutAmount ?? 0);
        const bal0 = await usdcBalance(r.evm_address);
        const bal = bal0 == null ? null : bal0 - usdcOwedToOthers(await openRoutesOf(r.user_id), r.id);
        if (!(paid > 0) || bal == null || bal + 1e-6 < paid) return go({ bridge_out_txid: o.releaseTxHash ?? null }); // release not visible yet
        if (direct) {
          if (r.approval_origin === "p2p_mirror") {
            // The P2P trade still owns the TSD reservation. Its exact buyer transfer
            // happens in "swapping" only after this payout's Transfer logs prove it.
            return go(move("swapping", { usdc_amount: paid, amount_out: paid, bridge_out_txid: o.releaseTxHash ?? null }));
          }
          void notify(r, `Done: ${fmt(paid, 2)} USDC is in your EVM pocket. Tx ${o.releaseTxHash}`);
          return go(move("done", { usdc_amount: paid, amount_out: paid, bridge_out_txid: o.releaseTxHash ?? null }));
        }
        const { acquireAssetCapacity } = await import("@/lib/capacity.server");
        await acquireAssetCapacity(r.user_id,{kind:"tsd_route",id:r.id},[{
          phase:"usdc",asset:usdc().asset,address:r.evm_address,amount:paid,readBalance:()=>usdcBalance(r.evm_address),
        }]);
        const nextStage = observedTsdNextStage(r.authorized_at, "swapping");
        if (nextStage === "swapping") {
          const { tsdRoutePaymentAllowed } = await import("./tsd-approval.server");
          if (!(await tsdRoutePaymentAllowed(r.id, r.user_id))) {
            return go({ usdc_amount: paid, bridge_out_txid: o.releaseTxHash ?? null, error: "The USDC payout is recorded. AI execution is off, so no further payment will be sent." });
          }
        }
        return go(move(nextStage, {
          input_final_at: r.input_final_at ?? new Date().toISOString(), usdc_amount: paid, bridge_out_txid: o.releaseTxHash ?? null,
          ...(!r.authorized_at ? { error: "USDC arrived in your pocket. This historical route needs owner-approval review before another payment." } : {}),
        }));
      }
      case "swapping": {
        if (r.approval_origin === "p2p_mirror") {
          const { deliverP2pMirrorRoute } = await import("@/lib/p2p-mirror.server");
          const delivered = await deliverP2pMirrorRoute(r);
          return go(delivered.txid
            ? move("done", { usdc_txid: delivered.txid, amount_out: r.shown_out, error: null })
            : { error: delivered.error });
        }
        const wait = await gas(GAS_SWAP_LEG);
        if (wait) {
          if (wait.stage) return go(wait);
          return go(wait);
        }
        try {
          return go(await sendLeg(r, coin));
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          return go({ error: msg.slice(0, 300) });
        }
      }
      case "swap_sent":
        return followLeg(r, coin, go);
      default:
        return go({});
    }
  }

  // ---------------------------------- sell ----------------------------------
  switch (stage) {
    case "reserved": {
      const stop = await preflight();
      if (stop) return go(stop);
      return go(move(direct ? "minting" : "swapping", direct ? { usdc_amount: r.amount_in } : {}));
    }
    case "swapping": {
      if (anySendSource(coin)?.kind === "erc20") {
        const wait = await gas(GAS_SWAP_LEG);
        if (wait) return go(wait.stage ? wait : minutesSince(r.step_at) > 30 ? move("failed", { error: `${wait.error} Nothing was sent.` }) : wait);
      }
      try {
        return go(await sendLeg(r, coin));
      } catch (e) {
        // A failed child lookup is indeterminate, never proof that no artifact exists.
        return go({ error: `${e instanceof Error ? e.message : e} The team must check the earlier child before any replacement or release.`.slice(0,500) });
      }
    }
    case "swap_sent":
      return followLeg(r, coin, go);
    case "minting": {
      const amount = Math.floor(Number(r.usdc_amount) * 1e6) / 1e6;
      if (r.usdc_txid) {
        const { fetchEvmTxStatus } = await import("@/lib/evm.server");
        const s = await fetchEvmTxStatus(ETH, r.usdc_txid);
        const { tsdFinalPaymentFailure } = await import("./tsd-holds");
        if (tsdFinalPaymentFailure(s.success,s.confirmations)) return go(move("failed", { usdc_final_at: r.usdc_final_at ?? new Date().toISOString(), error: "The USDC transfer to TSD Bridge failed on Ethereum. Your USDC is still in your EVM pocket." }));
        if ((s.confirmations ?? 0) >= 1 && s.success === true) return go(move("bridging", { usdc_final_at: r.usdc_final_at ?? new Date().toISOString() }));
        const { recoverTsdPayment } = await import("./tsd-recovery.server");
        await recoverTsdPayment(r, "usdc");
        if (minutesSince(r.step_at) > TSD_ROUTE.lostTxMinutes && s.confirmations === 0) return go({ error: "Waiting for Ethereum to pick up the USDC transfer." });
        return go({});
      }
      const wait = await gas(GAS_USDC_TRANSFER);
      if (wait) return go(wait);
      const { createMintOrder, getBridgeOrder } = await import("./tsd-bridge.server");
      let orderId = r.bridge_order_id;
      let deposit = r.bridge_deposit;
      if (orderId) {
        // Never pay into an order that is closing: start a fresh one instead.
        const o = await getBridgeOrder(orderId);
        const left = o.expiresAt ? Date.parse(o.expiresAt) - Date.now() : Infinity;
        if (o.status !== "awaiting_deposit" || left < 10 * 60_000) {
          orderId = null;
          deposit = null;
        }
      }
      if (!orderId) {
        const o = await createMintOrder({ amount, recipient: r.txc_address, reference: r.id.slice(0, 8) });
        const problem = mintOrderProblem(o, { recipient: r.txc_address, maxFeeBps: Math.min(TSD_ROUTE.maxBridgeFeeBps, r.bridge_fee_bps) });
        if (problem) return go(move("failed", { error: `${problem} Your USDC is still in your EVM pocket.`, bridge_order_id: o.id ?? null }));
        orderId = o.id!;
        deposit = o.depositAddress ?? o.sendTo!;
        await save(r.id, { bridge_order_id: orderId, bridge_deposit: deposit }, r.working_until);
      }
      const bal0 = await usdcBalance(r.evm_address);
      const bal = bal0 == null ? null : bal0 - usdcOwedToOthers(await openRoutesOf(r.user_id), r.id);
      if (bal == null || bal + 1e-6 < amount) return go({ error: "Waiting for the USDC to show in your EVM pocket." });
      const { pocketSpendProblem } = await import("@/lib/set-asides.server");
      const usdcProblem = await pocketSpendProblem(r.user_id,"usdc",amount,{address:r.evm_address,network:ETH},{exceptTsdRouteId:r.id});
      if (usdcProblem) return go({error:usdcProblem});
      const { withPocketKey, tellMember } = await import("./send.server");
      const { erc20TransferData, signEip1559 } = await import("@/lib/evm/tx.server");
      const { sendRawTransaction, suggestFees } = await import("@/lib/evm.server");
      const { bytesToHex } = await import("@noble/hashes/utils.js");
      const cipher = await ciphertextFor(r);
      const { withEvmSignLock, EvmSignBusy } = await import("@/lib/evm/sign-lock.server");
      // Audit LN2: nonce read → broadcast under the pocket's one-send-at-a-time hold.
      let early: unknown = undefined;
      let tx: { hash: string; raw: string };
      try {
        tx = await withEvmSignLock(ETH, r.evm_address, async ({ nextNonce }) => {
          const [nonce, fees] = await Promise.all([nextNonce(), suggestFees(ETH)]);
          if (!fees) throw new EvmSignBusy();
          const { fetchTokenBalance } = await import("@/lib/evm.server");
          const { assertTsdCoinAvailable } = await import("./tsd-holds.server");
          await assertTsdCoinAvailable(r.user_id,"ETH.ETH",await fetchTokenBalance(ETH,null,r.evm_address,18),Number(GAS_USDC_TRANSFER*fees.maxFeePerGas)/1e18,r.id);
          const units = BigInt(Math.round(amount * 1e6));
          const t = await withPocketKey(cipher, "EVM", r.evm_address, async (priv) =>
            signEip1559({ privateKeyHex: bytesToHex(priv), chainId: 1, nonce, ...fees, gasLimit: GAS_USDC_TRANSFER, to: BRIDGE_USDC_CONTRACT, value: 0n, data: erc20TransferData(deposit!, units) }));
          const { recordTsdPayment } = await import("./tsd-recovery.server");
          await recordTsdPayment(r, "usdc", t.hash, t.raw, nonce);
          try {
            await sendRawTransaction(ETH, t.raw);
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            if (!maybeBroadcast(msg)) {
              // Keep signed evidence even on a definite refusal: never turn a retry into a new payment.
              await save(r.id, { error: `USDC payment needs review: ${msg.slice(0, 250)}` }, r.working_until);
              early = false;
            } else early = { sentMsg: msg };
          }
          return t;
        });
      } catch (e) {
        if (e instanceof EvmSignBusy) return go({ error: "Ethereum node unreachable or another send is going out; retrying." });
        throw e;
      }
      if (early === false) return false;
      if (early && typeof early === "object") return go({ error: `Sent, waiting for Ethereum to confirm (${(early as { sentMsg: string }).sentMsg}).` });
      void tellMember(r.user_id, `Sent ${fmt(amount, 2)} USDC to TSD Bridge; your TSD is on its way. Tx ${tx.hash}`, [
        `Sent ${fmt(amount, 2)} USDC from your EVM pocket to TSD Bridge (order ${orderId})`,
        `TSD Bridge issues TSD to your own TXC pocket ${r.txc_address}`,
        `Network transaction ${tx.hash}`,
      ]);
      return go({});
    }
    case "bridging": {
      const { getBridgeOrder } = await import("./tsd-bridge.server");
      const o = await getBridgeOrder(r.bridge_order_id!);
      const p = bridgeProgress(o, "sell");
      if (p === "waiting") return go({});
      if (p !== "paid") return go(move("failed", { error: `TSD Bridge reports this order ${o.status}${o.error ? ` (${o.error})` : ""}. The team will sort it out with them.` }));
      const got = afterBridgeFee(Number(o.amountReceived ?? r.usdc_amount), r.bridge_fee_bps);
      void notify(r, `Done: about ${fmt(got, 2)} TSD is in your trading pocket. Tx ${o.mintTxid ?? o.releaseTxHash}`);
      return go(move("done", { amount_out: got, bridge_out_txid: o.mintTxid ?? o.releaseTxHash ?? null }));
    }
    default:
      return go({});
  }
}

/** Follow the swap leg through swap_sends (refreshed from THORChain / Maya). */
async function followLeg(r: Row, coin: SwapCoin, go: (p: Patch) => Promise<boolean>): Promise<boolean> {
  const { refreshSwapSends } = await import("./send.server");
  await refreshSwapSends(r.user_id).catch(() => undefined);
  const { data: s, error: childError } = await supabaseAdmin.from("swap_sends").select("status, txid, approve_txid, reset_txid, out_txid, expected_out, signing_until").eq("id", r.swap_send_id!).single();
  if (childError || !s) return go({ error: "Lost track of the swap step; the team will check." });
  const buy = r.direction === "buy";
  const label = PROTOCOL_LABEL[legProtocol(r)];
  if (s.txid && (buy ? !r.child_final_at : !r.input_final_at)) {
    const { WITHDRAW_COINS } = await import("@/lib/withdraw/catalog");
    const { txStatus, withdrawalTsdAsset } = await import("@/lib/withdraw/send.server");
    const asset = buy ? usdc().asset : coin.asset;
    const source = WITHDRAW_COINS.find(c=>withdrawalTsdAsset(c)?.toLowerCase()===asset.toLowerCase());
    const proof = source ? await txStatus(source,s.txid).catch(()=>null) : null;
    if (proof && (proof.confirmations ?? 0)>=1 && proof.success !== null) {
      const final = buy ? {child_final_at:new Date().toISOString()} : {input_final_at:new Date().toISOString()};
      if (proof.success === false) return go(move("failed",{...final,child_final_at:new Date().toISOString(),error:"The input transaction was rejected in a final block. No replacement will be sent."}));
      return go(final);
    }
  }
  if (s.status === "done") {
    if (buy) {
      const hmeNote = landsOutsideHmeWallet(coin) ? ` HME Wallet can't hold ${coin.symbol} — swap it back to TSD on Seeds before you revoke Seeds' access.` : "";
      void notify(r, `Done: your ${coin.symbol} is in your trading pocket. Tx ${s.out_txid ?? s.txid}.${hmeNote}`);
      // QA-0023: record what the swap network actually paid out, not the quote.
      const paid = s.txid ? await legOutputAsset(legProtocol(r), s.txid, coin.asset) : null;
      return go(move("done", { child_final_at: r.child_final_at ?? new Date().toISOString(), amount_out: paid ?? s.expected_out }));
    }
    const out = await legOutputUsdc(legProtocol(r), s.txid!);
    if (out !== null) {
      const { acquireAssetCapacity } = await import("@/lib/capacity.server");
      await acquireAssetCapacity(r.user_id,{kind:"tsd_route",id:r.id},[{
        phase:"usdc",asset:usdc().asset,address:r.evm_address,amount:out,readBalance:()=>usdcBalance(r.evm_address),
      }]);
    }
    const nextStage = observedTsdNextStage(r.authorized_at, "minting");
    if (nextStage === "minting") {
      const { tsdRoutePaymentAllowed } = await import("./tsd-approval.server");
      if (!(await tsdRoutePaymentAllowed(r.id, r.user_id))) {
        return go({ usdc_amount: out ?? Number(s.expected_out), error: "The USDC payout is recorded. AI execution is off, so no further payment will be sent." });
      }
    }
    return go(move(nextStage, {
      input_final_at: r.input_final_at ?? new Date().toISOString(), usdc_amount: out ?? Number(s.expected_out),
      ...(!r.authorized_at ? { error: "USDC arrived in your pocket. This historical route needs owner-approval review before another payment." } : {}),
    }));
  }
  if (s.status === "refunded") {
    void notify(r, buy ? `${label} refunded the USDC to your EVM pocket (price protection). Nothing was lost.` : `${label} refunded your ${coin.symbol} to your pocket. Nothing was lost.`);
    return go(move(buy ? "kept_usdc" : "refunded", { error: buy ? `${label} refunded the USDC to your EVM pocket.` : null }));
  }
  if (s.status === "failed") {
    if (r.approval_origin === "legacy") return go({ error: `The historical ${label} child needs the owner's separate recovery decision. No replacement was sent.` });
    const { count, error: evidenceError } = await supabaseAdmin
      .from("swap_payment_evidence")
      .select("swap_id", { count: "exact", head: true })
      .eq("swap_id", r.swap_send_id!);
    // An unavailable evidence answer is indeterminate, never permission to close.
    if (evidenceError || count === null) return go({ error: `The ${label} child's payment evidence could not be checked. The parent stays held; no replacement was sent.` });
    if (canCloseArtifactFreeFailedChild(s, count)) {
      return go(move(buy ? "kept_usdc" : "failed", {
        error: buy
          ? `The ${label} step stopped before any payment was signed or broadcast. Your USDC remains in your EVM pocket.`
          : `The ${label} step stopped before any payment was signed or broadcast. Your original coin remains in your pocket; no further payment was sent.`,
      }));
    }
    return go({ error: `The ${label} child needs an authoritative outcome check. Signed evidence stays protected; no replacement was sent.` });
  }
  return go({});
}

/** USDC the swap network actually paid out on Ethereum (1e8 units in /tx/status), or null if unreadable. */
async function legOutputUsdc(protocol: Protocol, txid: string): Promise<number | null> {
  return legOutputAsset(protocol, txid, usdc().asset);
}

/** Amount of `asset` the swap network actually paid out (OUT memo, 1e8 units), or null if unreadable. */
async function legOutputAsset(protocol: Protocol, txid: string, asset: string): Promise<number | null> {
  const { protocolTxStatus } = await import("./router.server");
  const { thorTxId } = await import("./send-rules");
  const s = (await protocolTxStatus(protocol, thorTxId(txid))) as { out_txs?: Array<{ memo?: string; chain?: string; coins?: Array<{ asset?: string; amount?: string }> }> } | null;
  // Maya also lists CACAO payouts on its own chain; only the payout in the wanted asset counts.
  return paidOut(s?.out_txs, asset);
}

/** Claim and advance one route, up to 4 steps in a row. Safe to call from anywhere, any time. */
export async function advanceRoute(id: string, stopWhen?: (stage: string) => boolean): Promise<void> {
  for (let i = 0; i < 4; i++) {
    const r = await claim(id);
    if (!r) return;
    let changed = false;
    try {
      changed = await step(r);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("tsd route step failed", id, r.stage, msg);
      await save(id, { error: msg.slice(0, 300) }, r.working_until).catch(() => undefined);
    } finally {
      await supabaseAdmin.from("tsd_routes").update({ working_until: null }).eq("id", id).eq("working_until", r.working_until!);
    }
    if (!changed) return;
    if (stopWhen) {
      const { data } = await supabaseAdmin.from("tsd_routes").select("stage").eq("id", id).single();
      if (!data || stopWhen(data.stage)) return;
    }
  }
}

/** Cron: every open route not checked in the last 45 seconds (10 per run). */
export async function advanceOpenRoutes(): Promise<{ checked: number }> {
  const stale = new Date(Date.now() - 45_000).toISOString();
  const { data } = await supabaseAdmin
    .from("tsd_routes")
    .select("id, stage")
    .not("stage", "in", "(done,refunded,kept_usdc,failed)")
    .or(`checked_at.is.null,checked_at.lt.${stale}`)
    .order("checked_at", { ascending: true, nullsFirst: true })
    .limit(10);
  for (const r of data ?? []) await advanceRoute(r.id);
  return { checked: data?.length ?? 0 };
}

/* ------------------------------ member actions ------------------------------ */

/** needs_ok: continue at the new price, or stop (buy keeps the USDC; sell hasn't sent anything). */
export async function answerRoute(userId: string, id: string, choice: "continue" | "stop") {
  const { data: r } = await supabaseAdmin.from("tsd_routes").select("*").eq("id", id).eq("user_id", userId).maybeSingle();
  if (!r) throw new Error("Swap not found.");
  const { mirrorMemberActionProblem } = await import("@/lib/p2p-mirror");
  const mirrorProblem = mirrorMemberActionProblem(r.approval_origin);
  if (mirrorProblem) throw new Error(mirrorProblem);
  if (choice === "stop" && r.stage === "swapping") return stopBeforeLeg(id);
  if (r.stage !== "needs_ok") throw new Error("This swap isn't waiting for you.");
  const buy = r.direction === "buy";
  if (choice === "stop") {
    const { data: stopped, error } = await supabaseAdmin.from("tsd_routes").update(move(buy ? "kept_usdc" : "failed", {
      error: buy ? "You kept the USDC in your EVM pocket." : "You cancelled. Nothing was sent.", updated_at: new Date().toISOString(),
    })).eq("id", id).eq("stage", "needs_ok").select("id");
    if (error) throw new Error(error.message);
    if (stopped?.length !== 1) throw new Error("Approval resumed this swap before cancellation. It was not cancelled; check its current progress.");
    return;
  }
  const fresh = Number(r.fresh_out);
  if (!(fresh > 0)) throw new Error("No new price to accept.");
  const { requestTsdRevisionApproval } = await import("./tsd-approval.server");
  await requestTsdRevisionApproval(id, userId);
  // The Telegram/PIN callback or the minute job consumes that separate approval.
  // The original route and its signed evidence remain immutable while it waits.
}

/**
 * SS1: the member stops a swap that is waiting to start its swap-network payment (for example while
 * that network is paused). It takes the same claim as the worker, so no payment step can be starting,
 * and closes only when no payment step was ever created. Nothing is sent, refunded or re-signed.
 */
async function stopBeforeLeg(id: string) {
  const r = await claim(id);
  if (!r) throw new Error("Seeds is working on this swap right now. It was not stopped; try again in a minute.");
  try {
    const { count, error } = await supabaseAdmin.from("swap_sends").select("id", { count: "exact", head: true }).eq("parent_id", id);
    const problem = stopBeforeLegProblem(r, error ? null : count);
    if (problem) throw new Error(problem);
    const buy = r.direction === "buy";
    await save(id, move(buy ? "kept_usdc" : "failed", {
      error: buy ? "You stopped this swap before its payment started. Your USDC is in your EVM pocket." : "You stopped this swap before its payment started. Nothing was sent.",
    }), r.working_until);
  } finally {
    await supabaseAdmin.from("tsd_routes").update({ working_until: null }).eq("id", id).eq("working_until", r.working_until!);
  }
}

export async function listTsdRoutes(userId: string) {
  const { data, error } = await supabaseAdmin
    .from("tsd_routes")
    .select("id, protocol, direction, coin, amount_in, amount_usd, shown_usdc, shown_out, fresh_out, usdc_amount, amount_out, stage, resume_stage, error, tsd_txid, usdc_txid, bridge_out_txid, bridge_order_id, swap_send_id, approval_origin, authorized_at, revision_approval_id, created_at, updated_at")
    .eq("user_id", userId)
    .is("parent_id", null)
    .order("created_at", { ascending: false })
    .limit(10);
  if (error) throw new Error(error.message);
  // A token swap's TSD Bridge step is shown inside that token swap, not as a second swap.
  const { data: dexLegs, error: dexErr } = await supabaseAdmin.from("dex_swaps").select("tsd_route_id").eq("user_id", userId).not("tsd_route_id", "is", null);
  if (dexErr) throw new Error(dexErr.message);
  const dexIds = new Set((dexLegs ?? []).map((d) => d.tsd_route_id));
  const rows = (data ?? []).filter((r) => !dexIds.has(r.id));
  // The swap step's transaction, so the swap can be tracked on RuneScan / MayaScan.
  const legIds = rows.map((r) => r.swap_send_id).filter((x): x is string => Boolean(x));
  const txids = new Map<string, string | null>();
  if (legIds.length) {
    const { data: legs, error: legErr } = await supabaseAdmin.from("swap_sends").select("id, txid").eq("user_id", userId).in("id", legIds);
    if (legErr) throw new Error(legErr.message);
    for (const l of legs ?? []) txids.set(l.id, l.txid);
  }
  return rows.map((r) => ({ ...r, swap_txid: r.swap_send_id ? (txids.get(r.swap_send_id) ?? null) : null }));
}

export { isTerminal };
