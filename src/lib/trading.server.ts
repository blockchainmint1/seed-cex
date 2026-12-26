/**
 * Escrow matching engine.
 *
 * Matching necessarily touches the *counterparty's* order row and writes trade,
 * escrow, and audit rows on behalf of both sides, so it runs with the service
 * role. Every entry point here is only ever reached from a server function that
 * has already authenticated the caller through `requireSupabaseAuth`, and the
 * caller's id is passed in explicitly — never read from request data.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getLeg, getPair, retiredMarketProblem, type LegId } from "@/lib/chains";
import { clampSlippagePct, marketFinalStatus, marketOrderPrice } from "@/lib/market-order";

type Side = "buy" | "sell";
type Leg = LegId;

export type PlaceOrderInput =
  | { type?: "limit"; side: Side; price: number; amount: number }
  | { type: "market"; side: Side; amount: number; slippagePct?: number };

/** Deterministic stand-in for a real 2-of-3 multisig address (Phase 2). */
function simulatedEscrowAddress(leg: Leg, tradeId: string): string {
  const compact = tradeId.replace(/-/g, "");
  // EVM legs get a 0x-shaped placeholder; UTXO/Omni legs a base58-shaped one.
  return getLeg(leg).kind === "evm" ? `0x${compact.slice(0, 40)}` : `T${compact.slice(0, 32)}`;
}

/** Audit C2: the free-coins check and the hold it leads to run one at a time per member. */
/**
 * Match an order the member has ALREADY approved in Telegram (order-approval.server.ts):
 * `orderId` is the approved request's id and becomes the order's id, so every fill can find
 * that one approval; a market order passes the price protection it showed in the tap.
 */
export type MatchOptions = { orderId?: string; marketPrice?: number };

export async function matchOrder(userId: string, pair: string, input: PlaceOrderInput, opts: MatchOptions = {}) {
  const { withPocketSpendLock } = await import("@/lib/set-asides.server");
  return withPocketSpendLock(userId, () => matchOrderUnlocked(userId, pair, input, opts));
}

/** Account-level reasons this member can't place orders right now (frozen, repeat failures), or null. */
export async function orderGateProblem(userId: string): Promise<string | null> {
  // A member whose trade payment vanished can't trade until an admin clears it (audit #3 A1).
  const { tradingFrozenReason } = await import("@/lib/settle/confirm.server");
  const frozen = await tradingFrozenReason(userId);
  if (frozen) return frozen;
  // Three failed matches on this member's side in a day pause placing orders (audit R2).
  const { orderPauseFor } = await import("@/lib/order-pause.server");
  const { repeatFailureMessage } = await import("@/lib/order-readiness");
  const pause = await orderPauseFor(userId);
  if (pause.paused && pause.untilMs) return repeatFailureMessage(pause.untilMs);
  return null;
}

async function matchOrderUnlocked(userId: string, pair: string, input: PlaceOrderInput, opts: MatchOptions) {
  const gate = await orderGateProblem(userId);
  if (gate) throw new Error(gate);
  const opposite: Side = input.side === "buy" ? "sell" : "buy";
  // Which asset the quote leg delivers: TSD (Omni #39) or USDC (EVM).
  const { baseLeg, quoteLeg } = getPair(pair);
  // Checked again when the approved order reaches the book: the switch or the member's group may have changed since the tap.
  const earlyAccess = pair === "BTC_TSD" ? await (await import("@/lib/paths/access.server")).isEarlyAccess(userId) : false;
  const retired = retiredMarketProblem(getPair(pair), earlyAccess);
  if (retired) throw new Error(retired);

  if (pair === "BTC_TSD") {
    if (!opts.orderId) throw new Error("Native Bitcoin requires a fresh order approval.");
    const { data: req, error } = await supabaseAdmin.from("order_requests").select("user_id,settlement_model").eq("id", opts.orderId).maybeSingle();
    if (error || !req || req.user_id !== userId || req.settlement_model !== "native_btc") throw new Error("This old request cannot authorize native Bitcoin. Place a new order.");
  }
  const isMarket = input.type === "market";

  // Approval and matching share this lookup: self-orders are excluded before
  // the 25-row cutoff, and a limit order only sees prices that cross.
  const { opposingBook } = await import("@/lib/order-book.server");
  // The Bitcoin book in early access holds early-access members' orders only (audit SEEDS-018): an order left
  // on it by anyone else is never chosen, so a match is always between two members who may both settle.
  const { matchableOwners } = await import("@/lib/btc/early-book.server");
  let candidates = await opposingBook(userId, pair, opposite, input.side, isMarket ? null : input.price, await matchableOwners(pair));

  let price: number;
  if (isMarket) {
    const best = candidates[0] ? Number(candidates[0].price) : null;
    if (best == null) {
      // Nothing is written: a market order with nothing to take is refused.
      throw new Error(
        input.side === "buy"
          ? "Nobody is selling right now, so a market buy can't fill. Try a limit order instead."
          : "Nobody is buying right now, so a market sell can't fill. Try a limit order instead.",
      );
    }
    // The protection the member approved in Telegram wins; it is never recomputed after the tap.
    price = opts.marketPrice ?? marketOrderPrice(input.side, candidates.map((o) => ({ price: Number(o.price), amount: Number(o.amount) - Number(o.filled) })), input.amount, clampSlippagePct(input.slippagePct));
    candidates = candidates.filter((o) =>
      input.side === "buy" ? Number(o.price) <= price + 1e-12 : Number(o.price) >= price - 1e-12,
    );
  } else {
    price = input.price;
  }

  const { belowPublishedMinimum, filtersForQuote, makerFillOutcome, orderEntryProblem } = await import("@/lib/order-filters");
  const filters = filtersForQuote(getPair(pair).quote);
  const filterProblem = orderEntryProblem(filters, price, input.amount);
  if (filterProblem) throw new Error(filterProblem);

  // Place order check (Bobby, Nov 22 2026): nobody who couldn't pay right now goes on
  // the book or takes from it. Rules in order-readiness.ts; the fill re-checks live.
  {
    const { payLegOf, payAmountOf } = await import("@/lib/order-readiness");
    const { orderPayProblem } = await import("@/lib/pocket-send/trade.server");
    const payLeg = payLegOf(pair, input.side);
    const problem = await orderPayProblem(userId, payLeg, payAmountOf(input.side, input.amount, price));
    if (problem) throw new Error(problem);
  }

  const { data: taker, error: takerError } = await supabaseAdmin
    .from("orders")
    .insert({
      ...(opts.orderId ? { id: opts.orderId } : {}),
      user_id: userId,
      settlement_model: pair === "BTC_TSD" ? "native_btc" : "legacy",
      pair,
      side: input.side,
      // For a market order this is the price protection: the worst price it
      // may fill at. It is never on the book (status starts cancelled).
      price,
      amount: input.amount,
      order_type: isMarket ? "market" : "limit",
      status: isMarket ? "cancelled" : "open",
    })
    .select("id")
    .single();
  if (takerError) throw new Error(takerError.message);

  let remaining = input.amount;
  let quoteTotal = 0;
  const tradeIds: string[] = [];
  const fills: Array<{ makerId: string; amount: number; price: number }> = [];
  const dustOrderIds: string[] = [];

  for (const maker of candidates) {
    if (remaining <= 1e-8) break;
    const makerRemaining = Number(maker.amount) - Number(maker.filled);
    if (makerRemaining <= 1e-8) continue;

    const fillAmount = Math.min(remaining, makerRemaining);
    const fillPrice = Number(maker.price); // price improvement goes to the taker

    // QA-0113: never create a fill below the pair's published minimums. An old
    // remainder that can never meet them is closed instead of passing its dust
    // tail from one match to the next; a larger maker stays available.
    if (belowPublishedMinimum(filters, fillPrice, fillAmount)) {
      if (belowPublishedMinimum(filters, fillPrice, makerRemaining)) {
        const { data: closed } = await supabaseAdmin
          .from("orders")
          .update({ status: "cancelled", cancel_reason: "below_minimum" })
          .eq("id", maker.id)
          .eq("filled", maker.filled)
          .in("status", ["open", "partial"])
          .select("id");
        if (closed?.length) dustOrderIds.push(maker.id);
      }
      continue;
    }

    // Compare-and-set on the maker's fill (security audit H5): if another taker
    // got there first, the row no longer matches and we skip this maker.
    const makerFilled = Number(maker.filled) + fillAmount;
    const makerOutcome = makerFillOutcome(filters, fillPrice, Number(maker.amount), makerFilled);
    const { data: claimed, error: claimError } = await supabaseAdmin
      .from("orders")
      .update({
        filled: makerFilled,
        status: makerOutcome.status,
        ...(makerOutcome.belowMinimum ? { cancel_reason: "below_minimum" } : {}),
      })
      .eq("id", maker.id)
      .eq("filled", maker.filled)
      .in("status", ["open", "partial"])
      .select("id");
    // A refused write is not "another taker got there first": say so in the server log
    // (Dec 20: a missing close reason in the database silently skipped crossing fills).
    if (claimError) console.error(`[match] maker ${maker.id} fill refused by the database: ${claimError.message}`);
    if (!claimed || claimed.length === 0) continue;
    // Keep the parent approval available for this committed fill and any guarded recovery.

    const { data: trade, error: tradeError } = await supabaseAdmin
      .from("trades")
      .insert({
        pair,
        maker_order_id: maker.id,
        taker_order_id: taker.id,
        maker_id: maker.user_id,
        taker_id: userId,
        side: input.side,
        price: fillPrice,
        amount: fillAmount,
        status: "matched",
      })
      .select("id")
      .single();
    if (tradeError) throw new Error(tradeError.message);

    await supabaseAdmin.from("escrows").insert([
      {
        trade_id: trade.id,
        leg: baseLeg,
        multisig_address: simulatedEscrowAddress(baseLeg, trade.id),
        expected_amount: fillAmount,
      },
      {
        trade_id: trade.id,
        leg: quoteLeg,
        multisig_address: simulatedEscrowAddress(quoteLeg, trade.id),
        expected_amount: fillAmount * fillPrice,
      },
    ]);

    await supabaseAdmin.from("trade_events").insert({
      trade_id: trade.id,
      actor_id: userId,
      event: "matched",
      detail: { price: fillPrice, amount: fillAmount, pair },
    });

    remaining -= fillAmount;
    quoteTotal += fillAmount * fillPrice;
    tradeIds.push(trade.id);
    if (maker.user_id) fills.push({ makerId: maker.user_id, amount: fillAmount, price: fillPrice });
  }

  const takerFilled = input.amount - remaining;
  const canRest = !isMarket && remaining > 1e-8 && !belowPublishedMinimum(filters, price, remaining);
  const { error: takerUpdateError } = await supabaseAdmin
    .from("orders")
    .update({
      filled: takerFilled,
      // Market orders and below-minimum limit remainders never rest (QA-0113).
      status: isMarket
        ? marketFinalStatus(input.amount, takerFilled)
        : remaining <= 1e-8
          ? "filled"
          : canRest
            ? takerFilled > 0
              ? "partial"
              : "open"
            : "cancelled",
      ...(!isMarket && remaining > 1e-8 && !canRest ? { cancel_reason: "below_minimum" } : {}),
    })
    .eq("id", taker.id);
  // Auditor CB2: a refused final write must never be silent — the fills above already stand.
  if (takerUpdateError) console.error(`[match] taker ${taker.id} final update refused by the database: ${takerUpdateError.message}`);

  // Old dust closed before any new fill needs no further fill approval and can end now.
  if (dustOrderIds.length) {
    const { endOrderApprovals } = await import("@/lib/order-approval/order-approval.server");
    await endOrderApprovals(dustOrderIds, "The remaining amount was below the pair's published minimum, so Seeds closed it.");
  }

  // Both sides hear about the fill; alerts never break the order path.
  const { alertOrderFilled } = await import("./alerts.server");
  const baseSymbol = getLeg(baseLeg).symbol;
  const quoteSymbol = getLeg(quoteLeg).symbol;
  for (const f of fills) {
    await alertOrderFilled({
      makerId: f.makerId,
      takerId: userId,
      baseSymbol,
      quoteSymbol,
      amount: f.amount,
      price: f.price,
    });
  }

  return {
    orderId: taker.id,
    type: isMarket ? ("market" as const) : ("limit" as const),
    filled: takerFilled,
    // Only a remainder that meets the published minimums may rest (QA-0113).
    resting: canRest ? remaining : 0,
    cancelled: isMarket || !canRest ? remaining : 0,
    avgPrice: takerFilled > 1e-8 ? quoteTotal / takerFilled : null,
    limitPrice: price,
    tradeIds,
  };
}

export type TradeRow = {
  id: string;
  pair: string;
  side: Side;
  price: number;
  amount: number;
  status: string;
  role: "maker" | "taker";
  createdAt: string;
  expiresAt: string;
  escrows: Array<{
    leg: Leg;
    address: string | null;
    expected: number;
    funded: number;
    status: string;
    releaseTxid: string | null;
    confirmations: number;
  }>;
};

export async function loadMyTrades(userId: string): Promise<TradeRow[]> {
  const { data, error } = await supabaseAdmin
    .from("trades")
    .select(
      "id, pair, side, price, amount, status, maker_id, taker_id, created_at, expires_at, escrows(leg, multisig_address, expected_amount, funded_amount, status, release_txid, confirmations)",
    )
    .or(`maker_id.eq.${userId},taker_id.eq.${userId}`)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);

  return (data ?? []).map((t) => ({
    id: t.id,
    pair: t.pair,
    side: t.side as Side,
    price: Number(t.price),
    amount: Number(t.amount),
    status: t.status,
    role: t.maker_id === userId ? ("maker" as const) : ("taker" as const),
    createdAt: t.created_at,
    expiresAt: t.expires_at,
    escrows: (t.escrows ?? []).map((e) => ({
      leg: e.leg as Leg,
      address: e.multisig_address,
      expected: Number(e.expected_amount),
      funded: Number(e.funded_amount),
      status: e.status,
      releaseTxid: e.release_txid,
      confirmations: Number(e.confirmations ?? 0),
    })),
  }));
}
