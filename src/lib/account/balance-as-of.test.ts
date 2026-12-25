import { describe, expect, test } from "bun:test";
import { staleBalances, staleSymbolsText } from "./balance-as-of";

describe("balance \"as of\" note (audit BL1)", () => {
  test("current balances get no note", () => {
    expect(staleBalances([{ symbol: "TXC", online: true, asOf: null }, { symbol: "TSD", online: true }, null])).toBeNull();
  });
  test("an older copy is named with the oldest time", () => {
    expect(staleBalances([
      { symbol: "TXC", online: true, asOf: 2_000 },
      { symbol: "TSD", online: true, asOf: 1_000 },
      { symbol: "LTC", online: true, asOf: null },
    ])).toEqual({ at: 1_000, symbols: ["TXC", "TSD"] });
  });
  test("an unavailable balance shows no number, so it is not dated", () => {
    expect(staleBalances([{ symbol: "TXC", online: false, asOf: 1_000 }])).toBeNull();
  });
  test("the same coin on several networks is named once; nonsense times are ignored", () => {
    expect(staleBalances([{ symbol: "ETH", asOf: 5 }, { symbol: "ETH", asOf: 9 }, { symbol: "USDC", asOf: Number.NaN }])).toEqual({ at: 5, symbols: ["ETH"] });
  });
  test("coin names read naturally", () => {
    expect(staleSymbolsText(["TXC"])).toBe("TXC");
    expect(staleSymbolsText(["TXC", "TSD"])).toBe("TXC and TSD");
    expect(staleSymbolsText(["TXC", "TSD", "LTC"])).toBe("TXC, TSD and LTC");
    expect(staleSymbolsText(["TXC", "TSD", "LTC", "ISK", "BTC"])).toBe("TXC, TSD and 3 more");
  });
});
