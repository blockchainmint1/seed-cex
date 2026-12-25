/** 24-hour market numbers from the trade tape (newest first). Pure, tested. */
export type TapeLike = { createdAt: string; price: number; amount: number };

/** Only trades inside the last 24 hours count. With none, the last price stays but change is 0, volume 0, and there is no 24h high/low. */
export function statsFromTape(tape: TapeLike[], now = Date.now()) {
  if (!tape.length) return { last: null, changePct: null, high24h: null, low24h: null, volume24h: 0, quoteVolume24h: 0 };
  const cutoff = now - 86_400_000;
  const recent = tape.filter((t) => new Date(t.createdAt).getTime() >= cutoff);
  const last = tape[0]!.price;
  if (!recent.length) return { last, changePct: 0, high24h: null, low24h: null, volume24h: 0, quoteVolume24h: 0 };
  // Change is measured from the last price before the window when there is one, else the window's first trade.
  const before = tape.find((t) => new Date(t.createdAt).getTime() < cutoff);
  const first = before ? before.price : recent[recent.length - 1]!.price;
  const prices = recent.map((t) => t.price);
  return {
    last,
    changePct: first ? ((last - first) / first) * 100 : null,
    high24h: Math.max(...prices),
    low24h: Math.min(...prices),
    volume24h: recent.reduce((s, t) => s + t.amount, 0),
    quoteVolume24h: recent.reduce((s, t) => s + t.amount * t.price, 0),
  };
}

/** Dollar (TSD/USDC) value of settled trades in the last 24h. Every Seeds pair is quoted in TSD or USDC (both $1), so amount × price is dollars. */
export function settledDollarVolume(
  trades: { amount: number; price: number; status: string; createdAt: string }[],
  now = Date.now(),
): number {
  const cutoff = now - 86_400_000;
  return trades.reduce((s, t) => {
    if (t.status !== "settled" || new Date(t.createdAt).getTime() < cutoff) return s;
    const v = t.amount * t.price;
    return Number.isFinite(v) && v > 0 ? s + v : s;
  }, 0);
}

/**
 * SEEDS-004: every 24-hour number from one complete window with one cutoff.
 * `window` is every printed trade at or after the cutoff (newest first), `priorPrice` the last
 * printed price before the cutoff (null when there was none). Count, both volumes, high, low and
 * change all come from the same rows, so the terminal, the REST ticker and the stream agree.
 */
export type DayStats = { last: number | null; changePct: number | null; high24h: number | null; low24h: number | null; volume24h: number; quoteVolume24h: number; count: number };
export function dayStats(window: TapeLike[], priorPrice: number | null): DayStats {
  if (!window.length) return { last: priorPrice, changePct: priorPrice == null ? null : 0, high24h: null, low24h: null, volume24h: 0, quoteVolume24h: 0, count: 0 };
  const last = window[0]!.price;
  const first = priorPrice ?? window[window.length - 1]!.price;
  let high = -Infinity, low = Infinity, volume = 0, quote = 0;
  for (const t of window) {
    if (t.price > high) high = t.price;
    if (t.price < low) low = t.price;
    volume += t.amount;
    quote += t.amount * t.price;
  }
  return { last, changePct: first ? ((last - first) / first) * 100 : null, high24h: high, low24h: low, volume24h: volume, quoteVolume24h: quote, count: window.length };
}

/** Rows read per request when collecting a whole day (the data API returns at most 1,000 rows a call). */
export const DAY_PAGE = 1000;
/** A stop so a runaway read can't loop forever: 200,000 trades in a day. */
export const DAY_MAX_PAGES = 200;

/**
 * Reads a whole window page by page (newest first). `readPage(from, to)` returns rows from..to
 * inclusive, or null when the read failed; a failed page fails the whole window rather than
 * publishing numbers from part of a day.
 */
export async function collectWindow<T>(readPage: (from: number, to: number) => Promise<T[] | null>, pageSize = DAY_PAGE, maxPages = DAY_MAX_PAGES): Promise<T[] | null> {
  const out: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    const rows = await readPage(page * pageSize, page * pageSize + pageSize - 1);
    if (rows == null) return null;
    out.push(...rows);
    if (rows.length < pageSize) return out;
  }
  return out;
}

/** SEEDS-005: one side of the book, best price first, same-price orders added together, cut to `limit` levels. */
export function bookSide(rows: Array<{ price: string | number; amount: string | number; filled: string | number }>, desc: boolean, limit: number): { price: number; amount: number; total: number }[] {
  const byPrice = new Map<number, number>();
  for (const r of rows) {
    const remaining = Number(r.amount) - Number(r.filled);
    if (remaining <= 0) continue;
    const price = Number(r.price);
    byPrice.set(price, (byPrice.get(price) ?? 0) + remaining);
  }
  let running = 0;
  return [...byPrice.entries()].sort((a, b) => (desc ? b[0] - a[0] : a[0] - b[0])).slice(0, Math.max(0, limit)).map(([price, amount]) => {
    running += amount;
    return { price, amount, total: running };
  });
}
