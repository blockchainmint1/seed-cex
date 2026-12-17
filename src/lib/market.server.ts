import { statsFromTape } from "./market-stats";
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

export async function fetchOrderBook(pair: string): Promise<OrderBook> {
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

  const build = (map: Map<number, number>, desc: boolean): BookLevel[] => {
    const levels = [...map.entries()].sort((a, b) => (desc ? b[0] - a[0] : a[0] - b[0]));
    let running = 0;
    return levels.slice(0, BOOK_MAX_LEVELS).map(([price, amount]) => {
      running += amount;
      return { price, amount, total: running };
    });
  };

  const bids = build(bidMap, true);
  const asks = build(askMap, false);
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

export async function fetchStats(pair: string): Promise<MarketStats> {
  const tape = await fetchTape(pair, 200);
  const { quoteVolume24h: _q, ...stats } = statsFromTape(tape);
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
