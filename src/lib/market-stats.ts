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

/** Rows read per request (the data API returns at most 1,000 rows a call). */
export const DAY_PAGE = 1000;
/** The most rows one whole read may hold. Past it the read is refused, never cut short. */
export const COLLECT_MAX_ROWS = 200_000;

/** A whole result, or why there isn't one. A partial result is never returned. */
export type Collected<T> = { ok: true; rows: T[] } | { ok: false; reason: "read_failed" | "too_many" };

/**
 * Reads a whole result a page at a time by key, never by position (SEEDS-004/005/007).
 * `readAfter(key, limit)` returns up to `limit` rows whose key is greater than `key` (all rows
 * when key is null), in ascending key order, or null when the read failed. Because each page
 * starts after the last key seen, a row added or removed while reading can't shift the next page:
 * no row is returned twice and none is skipped by the paging itself.
 * The read ends only on an empty page. A page shorter than asked for is not the end: the data
 * API may return fewer rows than requested (its own row cap), so a short page proves nothing.
 * More than `maxRows` rows is "too_many", so a caller can say "unavailable" instead of
 * publishing numbers from part of the data.
 */
export async function collectByKey<T>(
  readAfter: (afterKey: string | null, limit: number) => Promise<T[] | null>,
  keyOf: (row: T) => string,
  pageSize = DAY_PAGE,
  maxRows = COLLECT_MAX_ROWS,
): Promise<Collected<T>> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let after: string | null = null;
  for (;;) {
    const page = await readAfter(after, pageSize);
    if (page == null) return { ok: false, reason: "read_failed" };
    if (!page.length) return { ok: true, rows };
    let fresh = 0;
    for (const row of page) {
      const key = keyOf(row);
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(row);
      fresh++;
    }
    if (rows.length > maxRows) return { ok: false, reason: "too_many" };
    // A page with nothing new means the reader ignored the key: stop rather than loop.
    if (!fresh) return { ok: false, reason: "read_failed" };
    after = keyOf(page[page.length - 1]!);
  }
}

/** A database timestamp as whole microseconds, so two trades in the same millisecond still order correctly. */
export function timestampMicros(iso: string): number {
  const ms = Date.parse(iso);
  const frac = /\.(\d+)/.exec(iso)?.[1] ?? "";
  const micros = Number((frac + "000000").slice(3, 6));
  return ms * 1000 + micros;
}
/** Newest first; trades at the same instant by id, newest id first. */
export function newestFirst<T extends { createdAt: string; id: string }>(rows: T[]): T[] {
  return [...rows].sort((x, y) => timestampMicros(y.createdAt) - timestampMicros(x.createdAt) || (x.id < y.id ? 1 : x.id > y.id ? -1 : 0));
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
