/** Daily closes for coins priced from their Uniswap pool (GeckoTerminal day candles, USD, base token). */
export const POOL_PREFIX = "POOL:eth:";

const ADDR = /^0x[0-9a-fA-F]{40}$/;
/** Swap networks → GeckoTerminal network ids. */
export const GT_NETWORK = { ethereum: "eth", base: "base", bsc: "bsc", pulsechain: "pulsechain" } as const;
const GT_IDS = new Set<string>(Object.values(GT_NETWORK));

/** "POOL:<gt net>:<pool>" (priced as the pool's base coin) or "POOL:<gt net>:<pool>:<token>" (priced as that coin). */
export function poolRef(swapCoin: string | null | undefined): { net: string; pool: string; token: string } | null {
  const parts = swapCoin?.split(":") ?? [];
  if (parts[0] !== "POOL" || (parts.length !== 3 && parts.length !== 4)) return null;
  const [, net, pool, token] = parts as [string, string, string, string | undefined];
  if (!GT_IDS.has(net) || !ADDR.test(pool) || (token !== undefined && !ADDR.test(token))) return null;
  return { net, pool, token: token ?? "base" };
}

export function poolAddressOf(swapCoin: string | null | undefined): string | null {
  return poolRef(swapCoin)?.pool ?? null;
}

/** Coins members add from Swap: this much pool money and price history, or they can't be tested honestly. */
export const ADD_MIN_LIQUIDITY_USD = 25_000;
export const ADD_MIN_DAYS = 30;
export const addedCoinId = (net: string, token: string) => `swap-${net}-${token.toLowerCase()}`;

/** The deepest pool for a coin from GeckoTerminal's token-pools list, if it holds enough money. */
export function bestPool(list: unknown): { pool: string; liquidityUsd: number } | null {
  if (!Array.isArray(list)) return null;
  let best: { pool: string; liquidityUsd: number } | null = null;
  for (const p of list as { attributes?: { address?: unknown; reserve_in_usd?: unknown } }[]) {
    const a = String(p?.attributes?.address ?? "");
    const r = Number(p?.attributes?.reserve_in_usd);
    if (!ADDR.test(a) || !Number.isFinite(r)) continue;
    if (!best || r > best.liquidityUsd) best = { pool: a, liquidityUsd: r };
  }
  return best && best.liquidityUsd >= ADD_MIN_LIQUIDITY_USD ? best : null;
}

/** Turns [ts, o, h, l, c, v] candles into finished-day rows; today's open candle is left out. */
export function poolDayRows(coinId: string, list: unknown, nowMs: number) {
  if (!Array.isArray(list)) return [];
  const today = new Date(nowMs).toISOString().slice(0, 10);
  const out: { coin_id: string; day: string; open: number; high: number; low: number; close: number; volume: number; source: string }[] = [];
  for (const c of list) {
    if (!Array.isArray(c) || c.length < 6) continue;
    const [ts, o, h, l, cl, v] = c.map(Number);
    if (![ts, o, h, l, cl, v].every(Number.isFinite) || cl! <= 0) continue;
    const day = new Date(ts! * 1000).toISOString().slice(0, 10);
    if (day >= today) continue;
    out.push({ coin_id: coinId, day, open: o!, high: h!, low: l!, close: cl!, volume: v!, source: "pool" });
  }
  // A day with no pool trades has no candle: it closes where the last trade left it (volume 0), through yesterday.
  out.sort((x, y) => x.day.localeCompare(y.day));
  const filled: typeof out = [];
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  for (let i = 0; i < out.length; i++) {
    const r = out[i]!;
    if (filled.length && filled[filled.length - 1]!.day === r.day) continue;
    filled.push(r);
    const until = out[i + 1]?.day ?? new Date(Date.parse(`${yesterday}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    for (let t = Date.parse(`${r.day}T00:00:00Z`) + 86_400_000; new Date(t).toISOString().slice(0, 10) < until; t += 86_400_000) {
      filled.push({ coin_id: coinId, day: new Date(t).toISOString().slice(0, 10), open: r.close, high: r.close, low: r.close, close: r.close, volume: 0, source: "pool" });
    }
  }
  return filled;
}

/** PS1: each member may add this many coins from Swap per rolling 24 hours. */
export const ADD_DAILY_CAP = 5;
export const addCapReached = (addedLast24h: number) => addedLast24h >= ADD_DAILY_CAP;

/** PS1: member-added coins (id swap-<net>-<contract>) are labelled with their short contract so a look-alike symbol can't pass as the real coin. */
export function memberCoinLabel(id: string): { member: boolean; contract: string | null } {
  const m = /^swap-[a-z0-9-]+?-(0x[0-9a-f]{40})$/.exec(id);
  if (!m) return { member: false, contract: null };
  const a = m[1]!;
  return { member: true, contract: `${a.slice(0, 6)}…${a.slice(-4)}` };
}
