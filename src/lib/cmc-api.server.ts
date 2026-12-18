import { statsFromTape } from "./market-stats";
/**
 * CoinMarketCap-compatible public market data.
 *
 * Implements CMC's "Ideal API" endpoint set (/summary, /assets, /ticker,
 * /orderbook/:market_pair, /trades/:market_pair) on top of our internal
 * order book. All numbers are plain JSON numbers; timestamps are unix ms.
 * The spec's own rules (no nulls, depth, levels, 24h of trades, whole-number trade ids)
 * live in cmc-spec.ts (tested). Addresses: /api/public/cmc/v1/* (and the same unversioned).
 */

import { PAIRS, retiredMarketProblem, type PairDef } from "./chains";
import { CMC_TRADES_MAX, cmcBook, cmcFigures, cmcFrozen, cmcTradeId, cmcTradeWindow, parseBookQuery, contractOf, parseTradesLimit, ucidOf, type MarketRow } from "./cmc-spec";
import { fetchMarketSnapshot, fetchOpenOrders, fetchOrderBook, fetchTape, type TapeEntry } from "./market.server";

/** CMC market_pair ticker, e.g. "TXC_USDC". */
export function cmcPair(p: PairDef): string {
  return `${p.base}_${p.quote}`;
}

export function resolvePair(marketPair: string): PairDef | null {
  const want = marketPair.trim().toUpperCase().replace(/[-/]/g, "_");
  return (
    PAIRS.find((p) => cmcPair(p) === want) ??
    PAIRS.find((p) => p.id.toUpperCase() === want) ??
    PAIRS.find((p) => p.slug.toUpperCase().replace(/-/g, "_") === want) ??
    null
  );
}

const ASSET_META: Record<string, { name: string; canWithdraw: boolean; canDeposit: boolean; type: string }> = {
  TXC: { name: "TEXITcoin", canWithdraw: true, canDeposit: true, type: "coin" },
  TSD: { name: "Texas Stable Dollar", canWithdraw: true, canDeposit: true, type: "token" },
  USDC: { name: "USD Coin", canWithdraw: true, canDeposit: true, type: "token" },
  USDT: { name: "Tether USD", canWithdraw: true, canDeposit: true, type: "token" },
  LTC: { name: "Litecoin", canWithdraw: true, canDeposit: true, type: "coin" },
  ISK: { name: "Iskandercoin", canWithdraw: true, canDeposit: true, type: "coin" },
  ZCU: { name: "ZeroChill", canWithdraw: true, canDeposit: true, type: "coin" },
  BTC: { name: "Bitcoin", canWithdraw: true, canDeposit: true, type: "coin" },
  ETH: { name: "Ether", canWithdraw: true, canDeposit: true, type: "coin" },
  PLS: { name: "PulseChain", canWithdraw: true, canDeposit: true, type: "coin" },
  HEX: { name: "HEX (Ethereum)", canWithdraw: true, canDeposit: true, type: "token" },
  pHEX: { name: "HEX (PulseChain)", canWithdraw: true, canDeposit: true, type: "token" },
  AVAX: { name: "Avalanche", canWithdraw: true, canDeposit: true, type: "coin" },
  HYPE: { name: "Hyperliquid", canWithdraw: true, canDeposit: true, type: "coin" },
};

export function buildAssets() {
  const out: Record<string, unknown> = {};
  for (const sym of new Set(PAIRS.flatMap((p) => [p.base, p.quote]))) {
    const meta = ASSET_META[sym];
    const ucid = ucidOf(sym);
    const contract = contractOf(sym);
    // No null values (CMC rule): a coin CMC doesn't list carries no id, and Seeds sets no
    // withdrawal minimum or maximum (it never holds members' coins), so those are left out.
    out[sym] = {
      name: meta?.name ?? sym,
      ...(ucid !== undefined ? { unified_cryptoasset_id: ucid } : {}),
      can_withdraw: meta?.canWithdraw ?? true,
      can_deposit: meta?.canDeposit ?? true,
      maker_fee: 0,
      taker_fee: 0,
      type: meta?.type ?? "coin",
      ...(contract ? { contractAddressUrl: contract.url, contractAddress: contract.address } : {}),
    };
  }
  return out;
}

type PairSnapshot = {
  pair: PairDef;
  stats: ReturnType<typeof statsFromTape>;
  book: Awaited<ReturnType<typeof fetchOrderBook>>;
  tape: TapeEntry[];
};

async function snapshot(pair: PairDef): Promise<PairSnapshot> {
  // One read of the newest 1,000 trades, so 24h volume, high and low cover a busy day.
  const [book, tape] = await Promise.all([fetchOrderBook(pair.id), fetchTape(pair.id, CMC_TRADES_MAX)]);
  return { pair, stats: statsFromTape(tape), book, tape };
}

export async function allSnapshots(): Promise<PairSnapshot[]> {
  return Promise.all(PAIRS.map(snapshot));
}

/** Every market's figures from one database read (cmc_market_snapshot), keyed by Seeds pair id. */
async function marketRows(): Promise<Map<string, MarketRow>> {
  const rows = await fetchMarketSnapshot();
  return new Map(rows.map((r) => [r.pair, r]));
}

/** The CMC summary everyone sees (homepage + public feed), rebuilt at most every few seconds. */
export async function sharedSummary() {
  const { shared } = await import("./cache/shared-cache.server");
  const { CACHE_TIMES } = await import("./cache/shared-cache-rules");
  return shared("cmc:summary", CACHE_TIMES.summary, async () => toSummary(await marketRows()));
}

/** The CMC ticker for the public feed, rebuilt at most every few seconds. */
export async function sharedTicker() {
  const { shared } = await import("./cache/shared-cache.server");
  const { CACHE_TIMES } = await import("./cache/shared-cache-rules");
  return shared("cmc:ticker", CACHE_TIMES.summary, async () => toTicker(await marketRows()));
}

/** /summary — one flat array of every market. */
export function toSummary(rows: Map<string, MarketRow>) {
  return PAIRS.map((pair) => {
    const f = cmcFigures(rows.get(pair.id));
    return {
      trading_pairs: cmcPair(pair),
      base_currency: pair.base,
      quote_currency: pair.quote,
      last_price: f.last,
      lowest_ask: f.ask,
      highest_bid: f.bid,
      base_volume: f.baseVolume,
      quote_volume: f.quoteVolume,
      price_change_percent_24h: f.changePct,
      highest_price_24h: f.high,
      lowest_price_24h: f.low,
    };
  });
}

/** /ticker — keyed by market_pair, CMC's canonical 24h ticker shape. */
export function toTicker(rows: Map<string, MarketRow>) {
  const out: Record<string, unknown> = {};
  for (const pair of PAIRS) {
    const f = cmcFigures(rows.get(pair.id));
    const baseId = ucidOf(pair.base), quoteId = ucidOf(pair.quote);
    out[cmcPair(pair)] = {
      ...(baseId !== undefined ? { base_id: baseId } : {}),
      ...(quoteId !== undefined ? { quote_id: quoteId } : {}),
      last_price: f.last,
      base_volume: f.baseVolume,
      quote_volume: f.quoteVolume,
      // A paused or retired order book reports as disabled, never as a live market.
      isFrozen: cmcFrozen(retiredMarketProblem(pair)),
    };
  }
  return out;
}

/** Trims binary-fraction noise (1166.7982062699998) without losing any real coin precision. */
const tidy = (v: number) => Number(v.toFixed(10));

export async function toOrderBook(pair: PairDef, depth: number, level: 1 | 2 | 3) {
  const orders = await fetchOpenOrders(pair.id);
  if (!orders) return null;
  const { bids, asks } = cmcBook(orders, depth, level);
  const rows = (side: [number, number][]) => side.map(([price, amount]) => [price, tidy(amount)]);
  return { timestamp: Date.now(), bids: rows(bids), asks: rows(asks) };
}

export async function toTrades(pair: PairDef, limit: number | null) {
  const tape = cmcTradeWindow(await fetchTape(pair.id, CMC_TRADES_MAX), limit);
  return tape.map((t) => ({
    trade_id: cmcTradeId(t.id),
    price: t.price,
    base_volume: t.amount,
    quote_volume: tidy(t.amount * t.price),
    timestamp: new Date(t.createdAt).getTime(),
    // The side of the order that took liquidity: buy = an ask was removed, sell = a bid was removed.
    type: t.side,
  }));
}

/* ------------------------- answers shared by both address sets ------------------------- */

export const cmcSummaryResponse = async () => marketJson(await sharedSummary());
export const cmcTickerResponse = async () => marketJson(await sharedTicker());
export const cmcAssetsResponse = async () => marketJson(buildAssets());

export async function cmcOrderBookResponse(request: Request, marketPair: string) {
  const pair = resolvePair(marketPair);
  if (!pair) return marketJson({ error: "Unknown market_pair" }, 404);
  const q = parseBookQuery(new URL(request.url).searchParams);
  if (!q.ok) return marketJson({ error: q.error }, 400);
  const book = await toOrderBook(pair, q.depth, q.level);
  // An unreadable book must not be reported as an empty one.
  return book ? marketJson(book) : marketJson({ error: "Order book unavailable" }, 503);
}

export async function cmcTradesResponse(request: Request, marketPair: string) {
  const pair = resolvePair(marketPair);
  if (!pair) return marketJson({ error: "Unknown market_pair" }, 404);
  const q = parseTradesLimit(new URL(request.url).searchParams);
  if (!q.ok) return marketJson({ error: q.error }, 400);
  return marketJson(await toTrades(pair, q.limit));
}

export function cmcIndexResponse() {
  const base = "/api/public/cmc/v1";
  return marketJson({
    exchange: "Seeds",
    spec: "CoinMarketCap Ideal API, spot exchanges (spec dated 24 Oct 2026)",
    version: "v1",
    markets: PAIRS.map(cmcPair),
    endpoints: {
      summary: `${base}/summary`,
      assets: `${base}/assets`,
      ticker: `${base}/ticker`,
      orderbook: `${base}/orderbook/{market_pair}?depth=0&level=2`,
      trades: `${base}/trades/{market_pair}`,
    },
  });
}

/** Shared response helper: JSON, CORS-open, short shared cache. */
export function marketJson(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=10, s-maxage=10",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, OPTIONS",
      "access-control-allow-headers": "content-type",
    },
  });
}

export const corsPreflight = () =>
  new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, OPTIONS",
      "access-control-allow-headers": "content-type",
    },
  });
