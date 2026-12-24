import { describe, expect, test } from "bun:test";
import { coinTotal, txcBalanceSource } from "./txc-balance";

describe("TXC display balance fallback (audit BL1)", () => {
  test("a working explorer answer is used as is", () => {
    expect(txcBalanceSource({ online: true }, false)).toBe("explorer");
    expect(txcBalanceSource({ online: true }, true)).toBe("explorer");
  });
  test("a failed explorer read asks the node", () => {
    expect(txcBalanceSource({ online: false }, false)).toBe("node");
    expect(txcBalanceSource(null, false)).toBe("node");
  });
  test("only one node read runs at a time; others show unavailable", () => {
    expect(txcBalanceSource({ online: false }, true)).toBe("unavailable");
    expect(txcBalanceSource(null, true)).toBe("unavailable");
  });
  test("coins add up without float noise", () => {
    expect(coinTotal([{ amount: 0.1 }, { amount: 0.2 }])).toBe(0.3);
    expect(coinTotal([{ amount: 2660.54632246 }, { amount: 283.45367754 }])).toBe(2944);
    expect(coinTotal([])).toBe(0);
  });
});
