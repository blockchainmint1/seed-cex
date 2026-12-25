import { describe, expect, test } from "bun:test";
import { overviewReadProblem, tradeTotals } from "./admin-accounts";
import { collectWindow } from "./market-stats";
import { fmtPairPrice, priceUnitLabel, HOME_PRICE_PAIR, getPair } from "./chains";

// SEEDS-007
describe("admin overview totals", () => {
  const since = "2026-12-24T00:00:00.000Z";
  const settled = (i: number) => ({ status: "settled", price: 2, amount: 1, created_at: i < 3 ? "2026-12-24T10:00:00.000Z" : "2026-11-01T00:00:00.000Z" });
  test("501 settled trades count as 501, read across pages", async () => {
    const rows = Array.from({ length: 501 }, (_, i) => settled(i));
    const all = await collectWindow(async (from, to) => rows.slice(from, to + 1), 100);
    const t = tradeTotals(all!, since);
    expect(t.tradesAll).toBe(501);
    expect(t.trades24h).toBe(3);
    expect(t.tradedQuoteValueAll).toBe(1002);
    expect(t.tradedQuoteValue24h).toBe(6);
  });
  test("an open trade older than the newest 500 is still counted as open", () => {
    const rows = [...Array.from({ length: 600 }, (_, i) => settled(i)), { status: "both_funded", price: 1, amount: 1, created_at: "2026-10-01T00:00:00.000Z" }];
    expect(tradeTotals(rows, since).openTrades).toBe(1);
  });
  test("a called-off match is not a trade and adds no value", () => {
    const t = tradeTotals([settled(0), { status: "timed_out", price: 9, amount: 9, created_at: "2026-12-24T11:00:00.000Z" }, { status: "refunded", price: 9, amount: 9, created_at: since }], since);
    expect(t).toEqual({ openTrades: 0, tradesAll: 1, trades24h: 1, tradedQuoteValueAll: 2, tradedQuoteValue24h: 2 });
  });
  test("a failed read is reported as unavailable, never as zero", () => {
    expect(overviewReadProblem({ trades: { error: null }, accounts: { error: null } })).toBeNull();
    expect(overviewReadProblem({ trades: null, accounts: { error: null } })).toMatch(/Couldn't read trades.*unavailable, not zero/);
    expect(overviewReadProblem({ trades: { error: null }, accounts: { error: { message: "timeout" } } })).toMatch(/accounts/);
  });
});

// SEEDS-006
describe("prices keep every stored digit", () => {
  test("two different order prices never render the same, on any pair", () => {
    for (const pair of ["PLS_TSD", "HEX_TSD", "PHEX_TSD", HOME_PRICE_PAIR].filter((id) => { try { getPair(id); return true; } catch { return false; } })) {
      expect(fmtPairPrice(0.000012, pair)).not.toBe(fmtPairPrice(0.000013, pair));
      expect(fmtPairPrice("0.00001234", pair)).toContain("0.00001234");
    }
    expect(fmtPairPrice(0.000012, "UNKNOWN_PAIR")).toBe("0.000012");
  });
  test("a round price still shows the pair's usual precision", () => {
    expect(fmtPairPrice(0.5, HOME_PRICE_PAIR)).toBe("0.50000");
    expect(fmtPairPrice("x", HOME_PRICE_PAIR)).toBe("—");
  });
});

// SEEDS-011
test("the home price is labelled from the pair it reads", () => {
  const p = getPair(HOME_PRICE_PAIR);
  expect(priceUnitLabel(HOME_PRICE_PAIR)).toBe(`${p.quote} per ${p.base}`);
  expect(priceUnitLabel(HOME_PRICE_PAIR)).toBe("TSD per TXC");
});
