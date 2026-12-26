import { bookSide, collectByKey, dayStats, newestFirst, type Collected, type DayStats } from "./market-stats";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

/**
 * Publishable-key client for public market data (order book + trade tape).
 * Never the service role — the book is behind narrow public SELECT policies.
 */
function publicClient() {
  const key = process.env.SUPABASE_PUBLISHABLE_KEY!;
  return createClient<Database>(process.env.SUPABASE_URL!, key, {
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) {
          h.delete("Authorization");
        }
        h.set("apikey", key);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
}

export type BookLevel = { price: number; amount: number; total: number };
export type OrderBook = {
  pair: string;
  bids: BookLevel[];
  asks: BookLevel[];
  spread: number | null;
  mid: number | null;
  /** Whole-book totals per side (every open level, not just the ones returned). */
  totals?: { bidSize: number; bidValue: number; bidLevels: number; askSize: number; askValue: number; askLevels: number };
  /** True when the book couldn't be read in full. The lists are then empty because nothing is known, not because nobody is trading. */
  unavailable?: true;
};

/** Most price levels per side sent to the page (the depth picker shows 12/25/50). */
export const BOOK_MAX_LEVELS = 50;
/** Most price levels per side the public depth API returns (its documented maximum). */
export const API_DEPTH_MAX_LEVELS = 1000;

type OpenOrderRow = { id: string; side: "buy" | "sell"; price: string | number; amount: string | number; filled: string | number; created_at: string };

/**
 * SEEDS-005: every open order of a pair, read by key until there are no more. One request returns
 * at most 1,000 rows, so a single read would cut a deep book short and could drop a whole side.
 */
async function readOpenOrderRows(pair: string): Promise<Collected<OpenOrderRow>> {
  const supabase = publicClient();
  const read = await collectByKey<OpenOrderRow>(async (after, limit) => {
    let query = supabase.from("orders").select("id, side, price, amount, filled, created_at").eq("pair", pair).in("status", ["open", "partial"]);
    if (pair === "BTC_TSD") query = query.eq("settlement_model", "native_btc");
    if (after) query = query.gt("id", after);
    const { data, error } = await query.order("id", { ascending: true }).limit(limit);
    if (error) { console.error("[market] order book read failed", error); return null; }
    return data ?? [];
  }, (r) => r.id);
  if (!read.ok || pair !== "BTC_TSD") return read;
  // The Bitcoin book in early access: orders from members outside the group are not part of it (audit SEEDS-018).
  // If who owns what can't be read, the book is unavailable rather than shown with orders that can't trade.
  try {
    const { bookOrderIds } = await import("@/lib/btc/early-book.server");
    const ids = await bookOrderIds(pair);
    return ids ? { ok: true, rows: read.rows.filter((r) => ids.has(r.id)) } : read;
  } catch (e) {
    console.error("[market] early-access book unavailable", e instanceof Error ? e.message : e);
    return { ok: false, reason: "read_failed" };
  }
}

/** The book from every open order: best prices, levels and whole-book totals are all from the full set. */
function bookFrom(pair: string, rows: OpenOrderRow[], maxLevels: number): OrderBook {
  const levels = Math.min(Math.max(1, Math.floor(maxLevels)), API_DEPTH_MAX_LEVELS);
  const buys = rows.filter((r) => r.side === "buy"), sells = rows.filter((r) => r.side === "sell");
  // Aggregate every order at each price first, then cut to the levels asked for.
  const allBids = bookSide(buys, true, Number.MAX_SAFE_INTEGER), allAsks = bookSide(sells, false, Number.MAX_SAFE_INTEGER);
  const sum = (side: BookLevel[]) => side.reduce((t, l) => ({ size: t.size + l.amount, value: t.value + l.price * l.amount }), { size: 0, value: 0 });
  const b = sum(allBids), a = sum(allAsks);
  const bestBid = allBids[0]?.price ?? null;
  const bestAsk = allAsks[0]?.price ?? null;
  return {
    pair,
    bids: allBids.slice(0, levels),
    asks: allAsks.slice(0, levels),
    spread: bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null,
    mid: bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : null,
    totals: { bidSize: b.size, bidValue: b.value, bidLevels: allBids.length, askSize: a.size, askValue: a.value, askLevels: allAsks.length },
  };
}

/** The book, or an error when it could not be read in full. For callers that must not publish a partial book (the depth API). */
export async function readOrderBook(pair: string, maxLevels = BOOK_MAX_LEVELS): Promise<OrderBook> {
  const read = await readOpenOrderRows(pair);
  if (!read.ok) throw new Error("The order book is unavailable right now.");
  return bookFrom(pair, read.rows, maxLevels);
}

/** The book for pages. When it can't be read in full it comes back empty and marked unavailable (logged), never partial. */
export async function fetchOrderBook(pair: string, maxLevels = BOOK_MAX_LEVELS): Promise<OrderBook> {
  const read = await readOpenOrderRows(pair);
  if (!read.ok) {
    console.error("[market] order book unavailable", read.reason);
    return { pair, bids: [], asks: [], spread: null, mid: null, unavailable: true };
  }
  return bookFrom(pair, read.rows, maxLevels);
}

/** Every open order with something left to fill, unaggregated, oldest first (CoinMarketCap feed: full depth, level 3). */
export async function fetchOpenOrders(pair: string): Promise<{ side: "buy" | "sell"; price: number; remaining: number }[] | null> {
  const read = await readOpenOrderRows(pair);
  if (!read.ok) return null;
  return [...read.rows].sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at) || (x.id < y.id ? -1 : 1))
    .map((r) => ({ side: r.side, price: Number(r.price), remaining: Number(r.amount) - Number(r.filled) }));
}

/** Every market's 24h figures and best bid/ask in one database read (CoinMarketCap summary and ticker). */
export async function fetchMarketSnapshot() {
  const { data, error } = await publicClient().rpc("cmc_market_snapshot");
  if (error) throw new Error(`market snapshot read failed: ${error.message}`);
  return data ?? [];
}

export type TapeEntry = {
  id: string;
  side: "buy" | "sell";
  price: number;
  amount: number;
  createdAt: string;
};

/** Shared with approval references; current trade exclusion and outside prices remain caller-specific. */
export const PRINTED_TRADE_FILTER = "and(first_sent_at.not.is.null,status.not.in.(timed_out,refunded),or(pair.neq.BTC_TSD,settlement_model.eq.native_btc))";

export async function fetchTape(pair: string, limit = 30): Promise<TapeEntry[]> {
  const supabase = publicClient();
  const { data, error } = await supabase
    .from("trades")
    .select("id, side, price, amount, created_at")
    .eq("pair", pair)
    // A match cancelled before anything moved never traded: it must not show on the
    // tape or set the last price, 24h volume, charts or the API (Nov 22 2026).
    .or(PRINTED_TRADE_FILTER)
    // Audit R4: a trade prints only once its first payment is on the way, so a match
    // cancelled minutes later never moves the last price backwards (API + CMC included).
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    console.error("[market] tape read failed", error);
    return [];
  }

  return (data ?? []).map((t) => ({
    id: t.id,
    side: t.side,
    price: Number(t.price),
    amount: Number(t.amount),
    createdAt: t.created_at,
  }));
}

export type MarketStats = {
  last: number | null;
  changePct: number | null;
  high24h: number | null;
  low24h: number | null;
  volume24h: number;
};

/**
 * SEEDS-004: every printed trade in one fixed window, [now - 24h, now], plus the last printed price
 * before it. Both ends are fixed before the first read and the rows are read by key, so a trade
 * that arrives while reading is outside the window and can't shift a page. Every 24-hour number
 * is derived from this one set. A failed or over-long read is an error, never part of a day.
 */
export async function fetchDayStats(pair: string, now = Date.now()): Promise<DayStats & { openTime: number; closeTime: number }> {
  const supabase = publicClient();
  const cutoff = now - 86_400_000;
  const since = new Date(cutoff).toISOString();
  const until = new Date(now).toISOString();
  const [window, prior] = await Promise.all([
    collectByKey(async (after, limit) => {
      let query = supabase.from("trades").select("id, price, amount, created_at").eq("pair", pair).or(PRINTED_TRADE_FILTER)
        .gte("created_at", since).lte("created_at", until);
      if (after) query = query.gt("id", after);
      const { data, error } = await query.order("id", { ascending: true }).limit(limit);
      if (error) { console.error("[market] day window read failed", error); return null; }
      return (data ?? []).map((t) => ({ id: t.id, price: Number(t.price), amount: Number(t.amount), createdAt: t.created_at }));
    }, (t) => t.id),
    supabase.from("trades").select("price").eq("pair", pair).or(PRINTED_TRADE_FILTER).lt("created_at", since)
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (!window.ok || prior.error) {
    if (!window.ok) console.error("[market] day numbers unavailable", window.reason);
    throw new Error("Market numbers are unavailable right now.");
  }
  return { ...dayStats(newestFirst(window.rows), prior.data ? Number(prior.data.price) : null), openTime: cutoff, closeTime: now };
}

export async function fetchStats(pair: string): Promise<MarketStats> {
  const { quoteVolume24h: _q, count: _c, openTime: _o, closeTime: _t, ...stats } = await fetchDayStats(pair);
  return stats;
}

export type Candle = { t: string; price: number };

export async function fetchSeries(pair: string): Promise<Candle[]> {
  const tape = await fetchTape(pair, 120);
  return tape
    .slice()
    .reverse()
    .map((t) => ({ t: t.createdAt, price: t.price }));
}
