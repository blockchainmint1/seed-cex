/** Daily closes for coins priced from their Uniswap pool (GeckoTerminal day candles, USD, base token). */
export const POOL_PREFIX = "POOL:eth:";

export function poolAddressOf(swapCoin: string | null | undefined): string | null {
  if (!swapCoin?.startsWith(POOL_PREFIX)) return null;
  const a = swapCoin.slice(POOL_PREFIX.length);
  return /^0x[0-9a-fA-F]{40}$/.test(a) ? a : null;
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
