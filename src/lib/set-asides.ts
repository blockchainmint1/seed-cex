/**
 * Coins set aside in a member's own pocket (pure, client-safe, tested).
 *
 * Seeds never holds member coins, so nothing is locked on-chain. Instead Seeds keeps
 * its own books (Bobby, Nov 22 2026): coins promised to open orders, to exchange trades
 * whose side hasn't been sent yet, and to live P2P sales are "set aside". They still sit
 * in the pocket, but Seeds won't withdraw, swap, lend or promise them to anything else,
 * and when they leave the pocket some other way the newest orders that can't be covered
 * are cancelled (order-cover.server.ts).
 */
import { CHAINS, LEGS, getLeg, type LegId } from "@/lib/chains";
import { payAmountOf, payLegOf, type OpenOrderRow } from "@/lib/order-readiness";

export type SetAside = {
  /** Promised to resting orders (their unfilled part). */
  orders: number;
  /** Exchange trades already matched whose side this member still has to send. */
  trades: number;
  /** Live P2P sales (open, paid or disputed). */
  p2p: number;
  /**
   * Seeds sends still waiting to leave (audit C3): withdrawals waiting for their tap or
   * hold, swaps and loan sends waiting for their Telegram tap. Counted against new
   * spends only — the order watch leaves it out, because once one of these goes out
   * the orders were already placed against what's left.
   */
  goingOut: number;
  total: number;
  openOrders: number;
};

export const NOTHING_SET_ASIDE: SetAside = { orders: 0, trades: 0, p2p: 0, goingOut: 0, total: 0, openOrders: 0 };

/** Spendable display amount; unknown balance or commitments never enables Max. */
export function availableAfterSetAsides(balance: number | null, held: number | null): number | null {
  if (balance == null || held == null || !Number.isFinite(balance) || !Number.isFinite(held) || balance < 0 || held < 0) return null;
  return Math.max(0, balance - held);
}

const EPS = 1e-8;
const round8 = (n: number) => Math.round(n * 1e8) / 1e8;
const fmt = (n: number) => String(Number(Math.max(0, n).toFixed(8)));

export type UnsentLeg = { leg: LegId; amount: number };

function orderLeg(o: OpenOrderRow): LegId | null {
  try {
    return payLegOf(o.pair, o.side);
  } catch {
    return null; // a retired market can't be filled
  }
}

function orderLeft(o: OpenOrderRow): number {
  const left = Math.max(0, Number(o.amount) - Number(o.filled));
  return payAmountOf(o.side, left, Number(o.price));
}

/** Everything set aside, per coin. */
export function setAsidesByLeg(i: {
  orders: OpenOrderRow[];
  unsentLegs: UnsentLeg[];
  p2p: Array<{ leg: LegId; amount: number }>;
  goingOut?: Array<{ leg: LegId; amount: number }>;
}): Partial<Record<LegId, SetAside>> {
  const out: Partial<Record<LegId, SetAside>> = {};
  const at = (leg: LegId) => (out[leg] ??= { ...NOTHING_SET_ASIDE });
  for (const o of i.orders) {
    const leg = orderLeg(o);
    if (!leg) continue;
    const left = orderLeft(o);
    if (left <= EPS) continue;
    const s = at(leg);
    s.orders += left;
    s.openOrders += 1;
  }
  for (const t of i.unsentLegs) if (t.amount > EPS) at(t.leg).trades += t.amount;
  for (const p of i.p2p) if (p.amount > EPS) at(p.leg).p2p += p.amount;
  for (const g of i.goingOut ?? []) if (g.amount > EPS) at(g.leg).goingOut += g.amount;
  for (const s of Object.values(out)) {
    s.orders = round8(s.orders);
    s.trades = round8(s.trades);
    s.p2p = round8(s.p2p);
    s.goingOut = round8(s.goingOut);
    s.total = round8(s.orders + s.trades + s.p2p + s.goingOut);
  }
  return out;
}

/**
 * Capacity reservations that set-asides already count as "trades" / "P2P sales" until their
 * payment is signed, and that end about a minute after it confirms. Everything else (an open
 * swap's coins and fees, withdrawals, loans) is a longer promise the order book must respect.
 */
const COUNTED_AS_TRADES = new Set(["escrow", "p2p_trade"]);
export function swapHoldRows<T extends { owner_kind: string }>(rows: T[]): T[] {
  return rows.filter((r) => !COUNTED_AS_TRADES.has(r.owner_kind));
}

/**
 * Trade d9b98833 (Dec 16 2026): can a trade side be paid without spending coins that belong
 * to the payer's unfinished swap? `swapHeld` = this coin on the paying network promised to
 * swaps. Plain reason for the payer, or null. An unreadable balance is left to the cover check.
 */
export function swapHeldTradeProblem(i: { symbol: string; balance: number | null; swapHeld: number; need: number }): string | null {
  if (!(i.swapHeld > EPS) || i.balance == null) return null;
  if (i.balance - i.swapHeld + EPS >= i.need) return null;
  return `${fmt(i.swapHeld)} ${i.symbol} in your trading pocket belongs to a swap that hasn't finished, which leaves ${fmt(i.balance - i.swapHeld)} ${i.symbol} for this ${fmt(i.need)} ${i.symbol} trade. Finish or stop that swap in My swaps, or add ${i.symbol}.`;
}

/** Plain words for what the coins are set aside for. */
export function setAsideWhat(s: SetAside): string {
  const parts: string[] = [];
  if (s.orders > EPS) parts.push(s.openOrders === 1 ? "an open order" : "open orders");
  if (s.trades > EPS) parts.push("trades being paid");
  if (s.p2p > EPS) parts.push("P2P sales");
  if (s.goingOut > EPS) parts.push("sends waiting to go out");
  if (parts.length <= 1) return parts[0] ?? "trades";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * Can this send go out without touching coins set aside for trades?
 * `balances`: the coin's balance per network (EVM coins like USDC can sit on several;
 * a fill is paid from any one network that covers it). `network` = where this send
 * comes from (null → taken from the biggest balance, the cautious choice).
 * Returns a plain reason, or null.
 */
export function spendProblem(i: {
  symbol: string;
  setAside: SetAside;
  balances: Array<{ network: string | null; balance: number }> | null;
  amount: number;
  network?: string | null;
}): string | null {
  const held = i.setAside.total;
  if (held <= EPS) return null;
  if (!i.balances || i.balances.length === 0) {
    return `Couldn't check how much ${i.symbol} is free right now (some is set aside for ${setAsideWhat(i.setAside)}). Nothing was sent. Try again in a minute.`;
  }
  const rows = i.balances.map((b) => ({ ...b }));
  // The network this send leaves from couldn't be read: don't guess.
  if (i.network != null && rows.some((b) => b.network != null) && !rows.some((b) => b.network === i.network)) {
    return `Couldn't check how much ${i.symbol} is free right now (some is set aside for ${setAsideWhat(i.setAside)}). Nothing was sent. Try again in a minute.`;
  }
  let from = i.network == null ? -1 : rows.findIndex((b) => b.network === i.network);
  if (from < 0) from = rows.reduce((best, b, k) => (b.balance > (rows[best]?.balance ?? -1) ? k : best), 0);
  const here = rows[from]?.balance ?? 0;
  const otherBest = rows.reduce((m, b, k) => (k === from ? m : Math.max(m, b.balance)), 0);
  const afterHere = here - i.amount;
  if (Math.max(afterHere, otherBest) + EPS >= held) return null;
  const free = otherBest + EPS >= held ? here : Math.max(0, here - held);
  // Audit C5: a coin on several networks (USDC, USDT) must cover its set-aside on ONE
  // network, because a fill is paid from one network. Say so, or the numbers look wrong.
  const networks = rows.filter((b) => b.network != null && b.balance > EPS).length;
  if (networks > 1) {
    return `Your ${setAsideWhat(i.setAside)} need ${fmt(held)} ${i.symbol} on a single network, because a fill is paid from one network. From this network you can use up to ${fmt(free)} ${i.symbol} right now. Cancel an order on the Activity page to free more. Nothing was sent.`;
  }
  return `${fmt(held)} ${i.symbol} in your pocket is set aside for ${setAsideWhat(i.setAside)}. You can use up to ${fmt(free)} ${i.symbol} right now. Cancel an order on the Activity page to free more. Nothing was sent.`;
}

export type CoverOrder = OpenOrderRow & { id: string; created_at: string };

/**
 * Audit C1: a shortfall seen once may be a send Seeds just made whose record isn't
 * updated yet (or explorer/node lag). Orders are cancelled only when the same coin is
 * still short on a later run: at least COVER_RECHECK_MS after it was first seen, and the
 * first sighting is forgotten after COVER_FLAG_TTL_MS.
 */
export const COVER_RECHECK_MS = 45_000;
export const COVER_FLAG_TTL_MS = 30 * 60_000;
export function coverStrike(firstSeenMs: number | null, nowMs: number): "flag" | "cancel" {
  if (firstSeenMs == null || !Number.isFinite(firstSeenMs)) return "flag";
  const age = nowMs - firstSeenMs;
  return age >= COVER_RECHECK_MS && age <= COVER_FLAG_TTL_MS ? "cancel" : "flag";
}

/** What the order watch holds the pocket to: everything except sends still waiting to leave. */
export const watchTotal = (s: SetAside) => round8(s.total - s.goingOut);

/** SW1: cover must exist on one network after its own swap holds; a missing read never cancels orders. */
export function orderWatchBalance(rows: Array<{ network: string | null; balance: number }> | null, held: Partial<Record<string, number>>, networks: readonly string[]): number | null {
  if (!rows?.length || networks.some((n) => !rows.some((r) => r.network === n))) return null;
  if (rows.some((r) => !Number.isFinite(r.balance) || !Number.isFinite(held[r.network ?? ""] ?? 0))) return null;
  return Math.max(0, ...rows.map((r) => r.balance - (held[r.network ?? ""] ?? 0)));
}

/**
 * The pocket no longer covers everything set aside for this coin: which orders come off
 * the book. Trades being paid and P2P sales can't be cancelled, so they keep first call on
 * the coins; open orders are cancelled newest first until the rest is covered.
 */
export function ordersToCancel(i: { leg: LegId; balance: number; fixed: number; orders: CoverOrder[] }): string[] {
  const mine = i.orders
    .filter((o) => orderLeg(o) === i.leg && orderLeft(o) > EPS)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  let promised = i.fixed + mine.reduce((s, o) => s + orderLeft(o), 0);
  const out: string[] = [];
  for (const o of mine) {
    if (promised <= i.balance + EPS) break;
    out.push(o.id);
    promised -= orderLeft(o);
  }
  return out;
}

/* ------------------------------ which coin is it? ----------------------------- */

const NETWORK_CODE: Record<string, string> = { ETH: "ethereum", BASE: "base", BSC: "bsc", LTC: "ltc" };

function evmLegFor(network: string, contract: string | null): LegId | null {
  const chain = CHAINS.find((c) => c.id === network);
  if (!chain) return null;
  for (const def of Object.values(LEGS)) {
    if (def.kind !== "evm" || !def.evmChains?.includes(chain.id)) continue;
    const asset = def.native
      ? chain.assets.find((a) => a.contract === null && a.symbol === def.symbol)
      : chain.assets.find((a) => a.contract && a.symbol === def.symbol);
    if (!asset) continue;
    if (def.native ? contract === null : asset.contract?.toLowerCase() === contract?.toLowerCase()) return def.id;
  }
  return null;
}

/** An EVM token (contract, or null for the network's own coin) → the Seeds coin it is, if any. */
export function legForEvmToken(network: string, contract: string | null): LegId | null {
  return evmLegFor(network, contract ? contract.toLowerCase() : null);
}

/** A THORChain/Maya asset ("ETH.USDC-0XA0B8…", "LTC.LTC") → the Seeds coin it is, if any. */
export function legForSwapAsset(asset: string): LegId | null {
  const [code, rest] = asset.split(".");
  if (!code || !rest) return null;
  if (code.toUpperCase() === "BTC") return rest.toUpperCase() === "BTC" ? "btc" : null;
  const network = NETWORK_CODE[code.toUpperCase()];
  if (!network) return null;
  if (network === "ltc") return rest.toUpperCase() === "LTC" ? "ltc" : null;
  const dash = rest.indexOf("-");
  return legForEvmToken(network, dash < 0 ? null : rest.slice(dash + 1));
}

/** A coin + network from Seeds' own lists (withdraw catalog, balance rows) → its Seeds coin. */
export function legForCoin(symbol: string, network: string): LegId | null {
  for (const def of Object.values(LEGS)) {
    if (def.symbol !== symbol) continue;
    if (def.kind === "evm" && def.evmChains?.some((c) => c === network)) return def.id;
    if (def.kind === "omni" && network === "txc-omni") return def.id;
    if (def.kind === "utxo" && def.chain === network) return def.id;
    if (def.kind === "xmr" && network === "xmr") return def.id;
    if (def.kind === "btc" && network === "btc") return def.id;
  }
  return null;
}

/**
 * Balance rows (one per coin + network) → how much of each row is set aside. A coin on
 * several networks (USDC, USDT) shows its set-aside on the network holding the most,
 * the one a fill would be paid from.
 */
export function rowSetAsides(
  rows: Array<{ key: string; symbol: string; network: string; balance: number | null }>,
  byLeg: Partial<Record<LegId, SetAside>>,
): Record<string, number> {
  const out: Record<string, number> = {};
  const byLegRows = new Map<LegId, typeof rows>();
  for (const r of rows) {
    const leg = legForCoin(r.symbol, r.network);
    if (!leg || !byLeg[leg]) continue;
    byLegRows.set(leg, [...(byLegRows.get(leg) ?? []), r]);
  }
  for (const [leg, list] of byLegRows) {
    const best = list.reduce((a, b) => ((b.balance ?? 0) > (a.balance ?? 0) ? b : a), list[0]!);
    out[best.key] = byLeg[leg]!.total;
  }
  return out;
}

/** Display symbol for a coin's set-aside line. */
export const legSymbol = (leg: LegId) => getLeg(leg).symbol;
