/**
 * Test helper: an in-memory stand-in for the data API client, so the real readers
 * (market.server.ts) can be run against controlled rows. Used only by tests; nothing in the app imports it.
 *
 * It behaves like the real API where the readers depend on it: at most `cap` rows per request
 * (the live API returns at most 1,000), filters, ordering and limit. `beforeRead` runs before
 * each request and may add rows, to act out writes that land while a reader is mid-way.
 */
export type Row = Record<string, unknown>;
export type FakeDb = {
  tables: Record<string, Row[]>;
  cap: number;
  /** Requests made so far, per table. */
  reads: Record<string, number>;
  beforeRead?: (table: string, readNumber: number) => void;
  /** Return true to make this request fail. */
  failRead?: (table: string, readNumber: number) => boolean;
};
export function fakeDb(tables: Record<string, Row[]>, cap = 1000): FakeDb {
  return { tables, cap, reads: {} };
}

const asTime = (v: unknown) => (typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) ? Date.parse(v) : null);
function compare(a: unknown, b: unknown): number {
  const ta = asTime(a), tb = asTime(b);
  if (ta !== null && tb !== null) return ta - tb;
  if (typeof a === "number" || typeof b === "number") return Number(a) - Number(b);
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}
/** The printed-trade rule (PRINTED_TRADE_FILTER): a first payment is on the way and the match was not called off. */
const printed = (r: Row) => r["first_sent_at"] != null && !["timed_out", "refunded"].includes(String(r["status"])) && (r["pair"] !== "BTC_TSD" || r["settlement_model"] === "native_btc");

export function fakeClient(db: FakeDb) {
  return {
    from(table: string) {
      const filters: ((r: Row) => boolean)[] = [];
      const orders: { col: string; asc: boolean }[] = [];
      let max = Infinity, single = false;
      const q = {
        select() { return q; },
        eq(col: string, v: unknown) { filters.push((r) => r[col] === v); return q; },
        in(col: string, vs: unknown[]) { filters.push((r) => vs.includes(r[col])); return q; },
        gt(col: string, v: unknown) { filters.push((r) => compare(r[col], v) > 0); return q; },
        gte(col: string, v: unknown) { filters.push((r) => compare(r[col], v) >= 0); return q; },
        lt(col: string, v: unknown) { filters.push((r) => compare(r[col], v) < 0); return q; },
        lte(col: string, v: unknown) { filters.push((r) => compare(r[col], v) <= 0); return q; },
        or() { filters.push(printed); return q; },
        order(col: string, o?: { ascending?: boolean }) { orders.push({ col, asc: o?.ascending !== false }); return q; },
        limit(n: number) { max = n; return q; },
        maybeSingle() { single = true; max = 1; return q; },
        then(resolve: (v: { data: unknown; error: unknown }) => void) {
          const n = (db.reads[table] = (db.reads[table] ?? 0) + 1);
          db.beforeRead?.(table, n);
          if (db.failRead?.(table, n)) return resolve({ data: null, error: { message: "read failed" } });
          let rows = (db.tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
          rows = [...rows].sort((x, y) => { for (const o of orders) { const c = compare(x[o.col], y[o.col]); if (c) return o.asc ? c : -c; } return 0; });
          rows = rows.slice(0, Math.min(max, db.cap));
          resolve({ data: single ? rows[0] ?? null : rows, error: null });
        },
      };
      return q;
    },
  };
}
