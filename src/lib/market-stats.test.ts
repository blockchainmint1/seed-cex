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
import { bookSide, collectWindow, dayStats } from "./market-stats";

describe("24-hour numbers from one complete window (SEEDS-004)", () => {
  const at = (i: number) => new Date(1_800_000_000_000 - i * 1000).toISOString();
  // The auditor's case: 501 one-unit trades in the last hour, the oldest at 2, the rest at 1, nothing earlier.
  const day = Array.from({ length: 501 }, (_, i) => ({ createdAt: at(i), price: i === 500 ? 2 : 1, amount: 1 }));
  const pages = (rows: typeof day) => async (from: number, to: number) => rows.slice(from, to + 1);

  test("501 trades: count, both volumes, high and change all describe the same 501 rows", async () => {
    const window = await collectWindow(pages(day), 200);
    expect(window?.length).toBe(501);
    expect(dayStats(window!, null)).toEqual({ last: 1, changePct: -50, high24h: 2, low24h: 1, volume24h: 501, quoteVolume24h: 502, count: 501 });
  });
  test("a day of more than 1,000 trades is read to the end", async () => {
    const big = Array.from({ length: 2345 }, (_, i) => ({ createdAt: at(i), price: 1, amount: 2 }));
    const window = await collectWindow(pages(big));
    expect(window?.length).toBe(2345);
    expect(dayStats(window!, 1).volume24h).toBe(4690);
    // A window that ends exactly on a page boundary still stops.
    expect((await collectWindow(pages(big.slice(0, 2000))))?.length).toBe(2000);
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
    expect(await collectWindow(async (from) => (from === 0 ? day.slice(0, 200) : null), 200)).toBeNull();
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
