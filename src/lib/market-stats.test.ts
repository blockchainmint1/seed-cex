import { describe, expect, test } from "bun:test";
import { statsFromTape } from "./market-stats";
const now = Date.parse("2026-11-26T14:37:00Z");
const old = [
  { createdAt: "2026-11-25T02:45:00Z", price: 0.12, amount: 40 },
  { createdAt: "2026-11-24T10:00:00Z", price: 0.15, amount: 40 },
  { createdAt: "2026-11-23T10:00:00Z", price: 0.2, amount: 40 },
];
test("QA-0015: trades older than 24h never count as 24h change or volume", () => {
  const s = statsFromTape(old, now);
  expect(s.last).toBe(0.12);
  expect(s.changePct).toBe(0);
  expect(s.volume24h).toBe(0);
  expect(s.high24h).toBeNull();
});
test("only trades inside 24h add to volume; change is against the last earlier price", () => {
  const s = statsFromTape([{ createdAt: "2026-11-26T12:00:00Z", price: 0.18, amount: 10 }, ...old], now);
  expect(s.volume24h).toBe(10);
  expect(s.changePct).toBeCloseTo(50, 6);
  expect(s.high24h).toBe(0.18);
});

// SEEDS-004 / SEEDS-005
import { COLLECT_MAX_ROWS, bookSide, collectByKey, dayStats, newestFirst, timestampMicros } from "./market-stats";

/** A keyed reader over in-memory rows: rows after `after` in key order, at most `limit`. */
const keyed = <T extends { id: string }>(rows: T[]) => async (after: string | null, limit: number) =>
  rows.filter((r) => after === null || r.id > after).sort((x, y) => (x.id < y.id ? -1 : 1)).slice(0, limit);
const idOf = (r: { id: string }) => r.id;
const pad = (i: number) => String(i).padStart(7, "0");

describe("24-hour numbers from one complete window (SEEDS-004)", () => {
  const at = (i: number) => new Date(1_800_000_000_000 - i * 1000).toISOString();
  // The auditor's case: 501 one-unit trades in the last hour, the oldest at 2, the rest at 1, nothing earlier.
  // Ids are deliberately not in time order: the reader pages by id and orders by time afterwards.
  const day = Array.from({ length: 501 }, (_, i) => ({ id: pad((i * 37) % 501), createdAt: at(i), price: i === 500 ? 2 : 1, amount: 1 }));

  test("501 trades: count, both volumes, high and change all describe the same 501 rows", async () => {
    const window = await collectByKey(keyed(day), idOf, 200);
    expect(window.ok && window.rows.length).toBe(501);
    expect(dayStats(newestFirst(window.ok ? window.rows : []), null)).toEqual({ last: 1, changePct: -50, high24h: 2, low24h: 1, volume24h: 501, quoteVolume24h: 502, count: 501 });
  });
  test("a day of more than 1,000 trades is read to the end, and a window ending on a page boundary still stops", async () => {
    const big = Array.from({ length: 2345 }, (_, i) => ({ id: pad(i), createdAt: at(i), price: 1, amount: 2 }));
    const window = await collectByKey(keyed(big), idOf);
    expect(window.ok && window.rows.length).toBe(2345);
    expect(dayStats(newestFirst(window.ok ? window.rows : []), 1).volume24h).toBe(4690);
    const exact = await collectByKey(keyed(big.slice(0, 2000)), idOf);
    expect(exact.ok && exact.rows.length).toBe(2000);
  });
  test("an earlier price is the change reference; without one it is the window's first trade", () => {
    const w = [{ createdAt: at(0), price: 3, amount: 1 }, { createdAt: at(1), price: 2, amount: 1 }];
    expect(dayStats(w, 1.5).changePct).toBe(100);
    expect(dayStats(w, null).changePct).toBe(50);
  });
  test("an empty window keeps the last earlier price and reports no activity", () => {
    expect(dayStats([], 4)).toEqual({ last: 4, changePct: 0, high24h: null, low24h: null, volume24h: 0, quoteVolume24h: 0, count: 0 });
    expect(dayStats([], null)).toEqual({ last: null, changePct: null, high24h: null, low24h: null, volume24h: 0, quoteVolume24h: 0, count: 0 });
  });
  test("a failed page fails the window instead of publishing part of a day", async () => {
    const read = keyed(day);
    expect(await collectByKey(async (after, limit) => (after === null ? read(after, limit) : null), idOf, 200)).toEqual({ ok: false, reason: "read_failed" });
  });
  test("trades in the same millisecond still order by their microseconds, then by id", () => {
    expect(timestampMicros("2026-12-25T10:00:00.123456+00:00") - timestampMicros("2026-12-25T10:00:00.123+00:00")).toBe(456);
    expect(timestampMicros("2026-12-25T10:00:00+00:00")).toBe(Date.parse("2026-12-25T10:00:00Z") * 1000);
    expect(timestampMicros("2026-12-25T10:00:00.5+00:00") - timestampMicros("2026-12-25T10:00:00+00:00")).toBe(500_000);
    const rows = [
      { id: "b", createdAt: "2026-12-25T10:00:00.123400+00:00" },
      { id: "a", createdAt: "2026-12-25T10:00:00.123456+00:00" },
      { id: "c", createdAt: "2026-12-25T10:00:00.1234+00:00" },
    ];
    expect(newestFirst(rows).map((r) => r.id)).toEqual(["a", "c", "b"]);
  });
});

describe("reading a whole result by key (SEEDS-004, SEEDS-007)", () => {
  test("rows added while reading are never returned twice and never push another row out", async () => {
    // Position-based paging repeats a row when a new one lands in front of the next page. Key-based paging can't.
    const rows = Array.from({ length: 1001 }, (_, i) => ({ id: pad(i * 2 + 10) }));
    let calls = 0;
    const read = async (after: string | null, limit: number) => {
      if (++calls === 2) rows.push({ id: pad(1) }, { id: pad(5000) }); // one before the key already passed, one after it
      return keyed(rows)(after, limit);
    };
    const got = await collectByKey(read, idOf, 1000);
    const ids = got.ok ? got.rows.map((r) => r.id) : [];
    expect(new Set(ids).size).toBe(ids.length);
    // All 1,001 original rows, plus the late row that sorts after the key. The late row before the key belongs to the next read.
    expect(ids.length).toBe(1002);
    expect(ids).toContain(pad(5000));
    expect(ids).not.toContain(pad(1));
  });
  test("a page shorter than asked for is not the end: the read stops only on an empty page", async () => {
    // The data API may return fewer rows than requested. Here it returns 7 at a time while 1,000 are asked for.
    const rows = Array.from({ length: 40 }, (_, i) => ({ id: pad(i) }));
    let calls = 0;
    const capped = async (after: string | null, limit: number) => { calls++; return (await keyed(rows)(after, limit)).slice(0, 7); };
    const got = await collectByKey(capped, idOf, 1000);
    expect(got.ok && got.rows.length).toBe(40);
    expect(calls).toBe(7); // six pages with rows, then the empty one that proves the end
    expect(await collectByKey(keyed([]), idOf)).toEqual({ ok: true, rows: [] });
  });
  test("a reader that ignores the key and returns the same short page again is stopped, not looped", async () => {
    const page = Array.from({ length: 3 }, (_, i) => ({ id: pad(i) }));
    expect(await collectByKey(async () => page, idOf, 10)).toEqual({ ok: false, reason: "read_failed" });
  });
  test("a reader that returns the same full page again is stopped, not looped", async () => {
    const page = Array.from({ length: 10 }, (_, i) => ({ id: pad(i) }));
    expect(await collectByKey(async () => page, idOf, 10)).toEqual({ ok: false, reason: "read_failed" });
  });
  test("199,999 and 200,000 rows are complete; 200,001 is refused, never cut to 200,000", async () => {
    expect(COLLECT_MAX_ROWS).toBe(200_000);
    const all = Array.from({ length: 200_001 }, (_, i) => ({ id: pad(i) }));
    // Already in key order, so a page is a slice (keeps this test fast).
    const reader = (n: number) => async (after: string | null, limit: number) => { const from = after === null ? 0 : Number(after) + 1; return all.slice(from, Math.min(n, from + limit)); };
    for (const n of [199_999, 200_000]) {
      const got = await collectByKey(reader(n), idOf);
      expect(got.ok && got.rows.length).toBe(n);
    }
    expect(await collectByKey(reader(200_001), idOf)).toEqual({ ok: false, reason: "too_many" });
  });
});

describe("order-book depth (SEEDS-005)", () => {
  // 101 distinct levels; the best level is made of two orders at the same price, one partly filled.
  const bids = [...Array.from({ length: 101 }, (_, i) => ({ price: String(1000 - i), amount: "2", filled: "0" })), { price: "1000", amount: "5", filled: "4" }, { price: "500", amount: "3", filled: "3" }];
  const asks = Array.from({ length: 101 }, (_, i) => ({ price: 2000 + i, amount: 1, filled: 0 }));
  test("each limit returns that many levels, up to the levels that exist", () => {
    for (const [limit, want] of [[10, 10], [50, 50], [100, 100], [1000, 101]] as const) {
      expect(bookSide(bids, true, limit).length).toBe(want);
      expect(bookSide(asks, false, limit).length).toBe(want);
    }
  });
  test("bids fall, asks rise, equal prices are added together and filled orders drop out", () => {
    const b = bookSide(bids, true, 100), a = bookSide(asks, false, 100);
    expect(b[0]).toEqual({ price: 1000, amount: 3, total: 3 });
    expect(b[1]).toEqual({ price: 999, amount: 2, total: 5 });
    expect(b.every((l, i) => i === 0 || l.price < b[i - 1]!.price)).toBe(true);
    expect(a.every((l, i) => i === 0 || l.price > a[i - 1]!.price)).toBe(true);
    expect(a[99]).toEqual({ price: 2099, amount: 1, total: 100 });
  });
});
