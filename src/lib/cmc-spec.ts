/**
 * CoinMarketCap "Ideal API" rules for spot exchanges (pure, tested; no I/O).
 * Spec read 16 Dec 2026 (last updated by CMC 24 Oct 2026). The points that shape this file:
 * no null values, full level-2 book by default, `depth` counts both sides together,
 * 24 hours of trades at minimum, and an integer trade id that is not a timestamp.
 */

/**
 * CoinMarketCap's own coin numbers (UCID), each read from CMC's coin map on 16 Dec 2026.
 * A coin CMC does not list has no entry and the field is left out (never null, never guessed):
 * TSD, ISK and ZCU are not listed. BTC and ETH remain unnumbered while their books are paused. Native BTC/TSD
 * is under review; add the verified Bitcoin id with its audited market opening. ETH/TSD remains retired.
 */
export const CMC_UCID: Readonly<Record<string, number>> = {
  TXC: 32744,
  USDC: 3408,
  USDT: 825,
  PYUSD: 27772,
  LTC: 2,
  PLS: 11145,
  HEX: 5015,
  pHEX: 28928,
  AVAX: 5805,
  HYPE: 32196,
};

export function ucidOf(symbol: string): number | undefined {
  return Object.hasOwn(CMC_UCID, symbol) ? CMC_UCID[symbol] : undefined;
}

/**
 * Token contracts for coins that live on exactly one network (the address Seeds itself trades).
 * Coins on their own chain have none, and a token on several networks is left out until every
 * address is verified. The field is omitted when there is nothing to state (never null).
 */
export const CMC_CONTRACTS: Readonly<Record<string, { address: string; url: string }>> = {
  HEX: { address: "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39", url: "https://etherscan.io/token/0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39" },
  pHEX: { address: "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39", url: "https://scan.pulsechain.com/token/0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39" },
};

export function contractOf(symbol: string): { address: string; url: string } | undefined {
  return Object.hasOwn(CMC_CONTRACTS, symbol) ? CMC_CONTRACTS[symbol] : undefined;
}

/** CoinMarketCap's isFrozen: 1 when the market takes no new orders (paused or retired), else 0. */
export function cmcFrozen(pauseProblem: string | null): 0 | 1 {
  return pauseProblem ? 1 : 0;
}

/**
 * A stable whole number for a trade, taken from 52 random bits of its id (the fixed
 * version digit is skipped). The same trade always gets the same number; it is not a time.
 */
export function cmcTradeId(uuid: string): number {
  const hex = uuid.replace(/-/g, "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error("trade id is not a uuid");
  return Number.parseInt(hex.slice(0, 12) + hex.slice(13, 14), 16);
}

export const CMC_DEPTHS = [0, 5, 10, 20, 50, 100, 500] as const;

/** `depth` and `level` from the address. Missing or 0 depth means the full book; level defaults to 2. */
export function parseBookQuery(q: URLSearchParams): { ok: true; depth: number; level: 1 | 2 | 3 } | { ok: false; error: string } {
  const rawDepth = q.get("depth");
  let depth = 0;
  if (rawDepth !== null && rawDepth !== "") {
    if (!/^\d{1,5}$/.test(rawDepth)) return { ok: false, error: "depth must be a whole number (0 = full order book)" };
    depth = Number(rawDepth);
  }
  const rawLevel = q.get("level");
  let level: 1 | 2 | 3 = 2;
  if (rawLevel !== null && rawLevel !== "") {
    if (rawLevel !== "1" && rawLevel !== "2" && rawLevel !== "3") return { ok: false, error: "level must be 1, 2 or 3" };
    level = Number(rawLevel) as 1 | 2 | 3;
  }
  return { ok: true, depth, level };
}

export type OpenOrder = { side: "buy" | "sell"; price: number; remaining: number };

/**
 * Both sides of the book as [price, amount] rows, best price first.
 * Level 1: best bid and ask only. Level 2: one row per price. Level 3: one row per order.
 * `depth` counts both sides together (100 = 50 bids + 50 asks); 0 = everything.
 */
export function cmcBook(orders: OpenOrder[], depth: number, level: 1 | 2 | 3): { bids: [number, number][]; asks: [number, number][] } {
  const side = (want: "buy" | "sell") => {
    const live = orders.filter((o) => o.side === want && o.remaining > 0 && o.price > 0 && Number.isFinite(o.price) && Number.isFinite(o.remaining));
    let rows: [number, number][];
    if (level === 3) rows = live.map((o) => [o.price, o.remaining]);
    else {
      const byPrice = new Map<number, number>();
      for (const o of live) byPrice.set(o.price, (byPrice.get(o.price) ?? 0) + o.remaining);
      rows = [...byPrice.entries()];
    }
    rows.sort((a, b) => (want === "buy" ? b[0] - a[0] : a[0] - b[0]));
    if (level === 1) return rows.slice(0, 1);
    return depth > 0 ? rows.slice(0, Math.max(1, Math.ceil(depth / 2))) : rows;
  };
  return { bids: side("buy"), asks: side("sell") };
}

/** Most trades one answer carries (the newest ones). */
export const CMC_TRADES_MAX = 1000;
const CMC_TRADES_QUIET_MIN = 100;

export function parseTradesLimit(q: URLSearchParams): { ok: true; limit: number | null } | { ok: false; error: string } {
  const raw = q.get("limit");
  if (raw === null || raw === "") return { ok: true, limit: null };
  if (!/^\d{1,4}$/.test(raw) || Number(raw) < 1 || Number(raw) > CMC_TRADES_MAX) return { ok: false, error: `limit must be 1 to ${CMC_TRADES_MAX}` };
  return { ok: true, limit: Number(raw) };
}

/**
 * Which trades to return from a newest-first tape. With no limit: every trade from the last
 * 24 hours, and never fewer than the newest 100 so a quiet market still shows its history.
 */
export function cmcTradeWindow<T extends { createdAt: string }>(tape: T[], limit: number | null, now = Date.now()): T[] {
  if (limit !== null) return tape.slice(0, limit);
  const cutoff = now - 86_400_000;
  const recent = tape.filter((t) => new Date(t.createdAt).getTime() >= cutoff).length;
  return tape.slice(0, Math.max(recent, CMC_TRADES_QUIET_MIN));
}

/** One market's row from the cmc_market_snapshot database read. Missing figures arrive as null. */
export type MarketRow = {
  pair: string;
  last_price: number | string | null;
  prior_price: number | string | null;
  first_price_24h: number | string | null;
  high_24h: number | string | null;
  low_24h: number | string | null;
  base_volume: number | string | null;
  quote_volume: number | string | null;
  best_bid: number | string | null;
  best_ask: number | string | null;
};

const figure = (v: number | string | null | undefined) => {
  const n = v === null || v === undefined ? 0 : Number(v);
  return Number.isFinite(n) && n > 0 ? Number(n.toFixed(10)) : 0;
};

/**
 * A market's 24h figures as plain numbers, 0 where there is nothing to report (never null).
 * Change is measured from the last price before the 24h window when there is one, else from
 * the window's first trade: the same rule as statsFromTape.
 */
export function cmcFigures(row: MarketRow | undefined) {
  const last = figure(row?.last_price);
  const traded = figure(row?.base_volume) > 0;
  const from = figure(row?.prior_price) || figure(row?.first_price_24h);
  const change = traded && last > 0 && from > 0 ? ((last - from) / from) * 100 : 0;
  return {
    last,
    bid: figure(row?.best_bid),
    ask: figure(row?.best_ask),
    baseVolume: figure(row?.base_volume),
    quoteVolume: figure(row?.quote_volume),
    changePct: Number(change.toFixed(8)),
    high: figure(row?.high_24h),
    low: figure(row?.low_24h),
  };
}
