/**
 * Finding your own orders in the order book (Mark via Bobby, Dec 4 2026).
 *
 * The book shows one row per price with every trader's size added together, so
 * a member's own order is invisible in the crowd. These pure helpers decide
 * which rows are "mine", how many rows must be shown to reach them, and which
 * of my orders the book simply isn't showing.
 *
 * Nothing here moves money: it only labels rows the server already published.
 */

export type OwnOrderLike = {
  pair: string;
  side: string;
  price: string | number;
  order_type: string;
  status: string;
};

export type BookLevelLike = { price: number };

/**
 * Prices arrive from the database as strings and from the book as numbers.
 * Eight decimals is the precision the books are built at, so both sides of a
 * comparison agree on the same text key.
 */
export function priceKey(price: string | number): string {
  const n = Number(price);
  return Number.isFinite(n) ? n.toFixed(8) : "";
}

export type OwnBookMarkers = {
  /** price keys of my resting BUY orders — they sit on the bid side */
  buy: Set<string>;
  /** price keys of my resting SELL orders — they sit on the ask side */
  sell: Set<string>;
  /** resting limit orders on this market (several may share one price) */
  resting: number;
  /** resting market orders: they never appear as a book row */
  market: number;
};

/** My open and partially filled orders on this market, split by book side. */
export function ownBookMarkers(orders: OwnOrderLike[], pair: string): OwnBookMarkers {
  const buy = new Set<string>();
  const sell = new Set<string>();
  let resting = 0;
  let market = 0;

  for (const o of orders) {
    if (o.pair !== pair) continue;
    if (o.status !== "open" && o.status !== "partial") continue;
    if (o.order_type === "market") {
      market += 1;
      continue;
    }
    const key = priceKey(o.price);
    if (!key) continue;
    if (o.side === "buy") buy.add(key);
    else if (o.side === "sell") sell.add(key);
    resting += 1;
  }

  return { buy, sell, resting, market };
}

/**
 * How many best-first rows to show until every one of my prices is on screen.
 * 0 when none of my prices are in this list at all.
 */
export function rowsNeeded(levels: BookLevelLike[], keys: Set<string>): number {
  if (keys.size === 0) return 0;
  let need = 0;
  levels.forEach((l, i) => {
    if (keys.has(priceKey(l.price))) need = Math.max(need, i + 1);
  });
  return need;
}

/** How many of my prices have no row in this list at all (trimmed, or gone). */
export function missingLevels(levels: BookLevelLike[], keys: Set<string>): number {
  if (keys.size === 0) return 0;
  const seen = new Set<string>();
  for (const l of levels) {
    const k = priceKey(l.price);
    if (keys.has(k)) seen.add(k);
  }
  return keys.size - seen.size;
}
