/** One coin held in a pocket at snapshot time. usd is null when Seeds has no price for it. */
export type Holding = { coin: string; network: string; amount: number; usd: number | null };

const DOLLAR = new Set(["TSD", "USDC", "USDT", "USD₮", "DAI"]);

/** Price lookup used by the daily snapshot: reference quote first, then Seeds' own book, then $1 for dollar coins. */
export function priceFor(symbol: string, quotes: Record<string, number>, ownBook: Record<string, number>): number | null {
  if (symbol === "TSD") return 1;
  const q = quotes[symbol];
  if (q != null && Number.isFinite(q) && q > 0) return q;
  const own = ownBook[symbol];
  if (own != null && Number.isFinite(own) && own > 0) return own;
  return DOLLAR.has(symbol) ? 1 : null;
}

/**
 * The homepage figure is republished after a forced scan only when that scan actually ran
 * (nothing was skipped) and found no wallet left unread. A run that never got the lease
 * measured nothing, so it must never rewrite the figure people are looking at.
 */
export function shouldPublishAfterScan(input: { taken: number; remaining: number; skipped?: string }): boolean {
  return !input.skipped && input.remaining === 0;
}

/** Dollar total of priced holdings; unpriced coins add nothing (never guessed). */
export function holdingsTotal(rows: Holding[]): number {
  let t = 0;
  for (const r of rows) if (r.usd != null && Number.isFinite(r.usd) && r.usd > 0) t += r.usd;
  return Math.round(t * 100) / 100;
}
