import { describe, expect, test } from "bun:test";
import { nextBalanceSort, sortBalances, type BalanceSortValues } from "./balance-sort";

const row = (coin: string, balance: number | null, inTrades = 0, value: number | null = balance): BalanceSortValues => ({ coin, balance, inTrades, available: balance == null ? null : Math.max(0, balance - inTrades), value });
const values = (r: BalanceSortValues) => r;

describe("balance sorting", () => {
  test("first coin click is alphabetical, numbers start largest-first, repeated clicks reverse", () => {
    expect(nextBalanceSort(null, "coin")).toEqual({ column: "coin", direction: "asc" });
    expect(nextBalanceSort(null, "balance")).toEqual({ column: "balance", direction: "desc" });
    expect(nextBalanceSort({ column: "balance", direction: "desc" }, "balance").direction).toBe("asc");
  });
  test("sorts numbers numerically and does not mutate the list", () => {
    const rows = [row("TXC", 2), row("ISK", 100), row("ZCU", 10)];
    expect(sortBalances(rows, { column: "balance", direction: "desc" }, values).map(r => r.balance)).toEqual([100, 10, 2]);
    expect(rows.map(r => r.balance)).toEqual([2, 100, 10]);
  });
  test("all five columns order the whole mixed list before a page is sliced", () => {
    const rows = [row("ZCU", 10, 8, 40), row("ETH", 2, 0, 500), row("TXC", 100, 90, 10)];
    for (const [column, coins] of [["coin", ["ETH", "TXC", "ZCU"]], ["balance", ["TXC", "ZCU", "ETH"]], ["inTrades", ["TXC", "ZCU", "ETH"]], ["available", ["TXC", "ZCU", "ETH"]], ["value", ["ETH", "ZCU", "TXC"]]] as const) {
      expect(sortBalances(rows, { column, direction: column === "coin" ? "asc" : "desc" }, values).map(r => r.coin)).toEqual([...coins]);
    }
    expect(sortBalances(rows, { column: "value", direction: "desc" }, values).slice(0, 1)[0]?.coin).toBe("ETH");
  });
  test("unavailable values stay last in both directions, zero is known, ties are stable", () => {
    const rows = [row("unknown", null), row("zero", 0), row("first", 2), row("second", 2), row("invalid", NaN)];
    expect(sortBalances(rows, { column: "balance", direction: "asc" }, values).map(r => r.coin)).toEqual(["zero", "first", "second", "unknown", "invalid"]);
    expect(sortBalances(rows, { column: "balance", direction: "desc" }, values).map(r => r.coin)).toEqual(["first", "second", "zero", "unknown", "invalid"]);
  });
});