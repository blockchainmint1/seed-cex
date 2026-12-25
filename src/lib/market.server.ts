import { bookSide, collectWindow, dayStats, type DayStats } from "./market-stats";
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
};

/** Most price levels per side sent to the page (the depth picker shows 12/25/50). */
export const BOOK_MAX_LEVELS = 50;
/** Most price levels per side the public depth API returns (its documented maximum). */
export const API_DEPTH_MAX_LEVELS = 1000;

function aggregate(rows: Array<{ price: string | number; amount: string | number; filled: string | number }>) {
  const byPrice = new Map<number, number>();
  for (const r of rows) {
    const price = Number(r.price);
    const remaining = Number(r.amount) - Number(r.filled);
    if (remaining <= 0) continue;
    byPrice.set(price, (byPrice.get(price) ?? 0) + remaining);
  }
  return byPrice;
}

export async function fetchOrderBook(pair: string, maxLevels = BOOK_MAX_LEVELS): Promise<OrderBook> {
  const supabase = publicClient();
  let query = supabase
    .from("orders")
    .select("side, price, amount, filled")
    .eq("pair", pair)
    .in("status", ["open", "partial"]);
  if (pair === "BTC_TSD") query = query.eq("settlement_model", "native_btc");
  const { data, error } = await query;

  if (error) {
    console.error("[market] order book read failed", error);
    return { pair, bids: [], asks: [], spread: null, mid: null };
  }

  const rows = data ?? [];
  const bidMap = aggregate(rows.filter((r) => r.side === "buy"));
  const askMap = aggregate(rows.filter((r) => r.side === "sell"));

  const levels = Math.min(Math.max(1, Math.floor(maxLevels)), API_DEPTH_MAX_LEVELS);
  const bids = bookSide(rows.filter((r) => r.side === "buy"), true, levels);
  const asks = bookSide(rows.filter((r) => r.side === "sell"), false, levels);
  const sum = (m: Map<number, number>) => [...m.entries()].reduce((t, [p, a]) => ({ size: t.size + a, value: t.value + p * a }), { size: 0, value: 0 });
  const b = sum(bidMap), a = sum(askMap);
  const totals = { bidSize: b.size, bidValue: b.value, bidLevels: bidMap.size, askSize: a.size, askValue: a.value, askLevels: askMap.size };
  const bestBid = bids[0]?.price ?? null;
  const bestAsk = asks[0]?.price ?? null;

  return {
    pair,
    bids,
    asks,
    spread: bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null,
    mid: bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : null,
    totals,
  };
}

/** Every open order with something left to fill, unaggregated (CoinMarketCap feed: full depth, level 3). */
export async function fetchOpenOrders(pair: string): Promise<{ side: "buy" | "sell"; price: number; remaining: number }[] | null> {
  let query = publicClient()
    .from("orders")
    .select("side, price, amount, filled")
    .eq("pair", pair)
    .in("status", ["open", "partial"])
    .order("created_at", { ascending: true });
  if (pair === "BTC_TSD") query = query.eq("settlement_model", "native_btc");
  const { data, error } = await query;
  if (error) {
    console.error("[market] open orders read failed", error);
    return null;
  }
  return (data ?? []).map((r) => ({ side: r.side, price: Number(r.price), remaining: Number(r.amount) - Number(r.filled) }));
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
 * SEEDS-004: the whole last 24 hours of printed trades (read page by page) plus the last printed
 * price before it, taken with one cutoff. Every 24-hour number is derived from this one read.
 */
export async function fetchDayStats(pair: string, now = Date.now()): Promise<DayStats & { openTime: number; closeTime: number }> {
  const supabase = publicClient();
  const cutoff = now - 86_400_000;
  const since = new Date(cutoff).toISOString();
  const [window, prior] = await Promise.all([
    collectWindow(async (from, to) => {
      const { data, error } = await supabase.from("trades").select("price, amount, created_at").eq("pair", pair).or(PRINTED_TRADE_FILTER)
        .gte("created_at", since).order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, to);
      if (error) { console.error("[market] day window read failed", error); return null; }
      return (data ?? []).map((t) => ({ price: Number(t.price), amount: Number(t.amount), createdAt: t.created_at }));
    }),
    supabase.from("trades").select("price").eq("pair", pair).or(PRINTED_TRADE_FILTER).lt("created_at", since)
      .order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (window == null || prior.error) throw new Error("Market numbers are unavailable right now.");
  return { ...dayStats(window, prior.data ? Number(prior.data.price) : null), openTime: cutoff, closeTime: now };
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
