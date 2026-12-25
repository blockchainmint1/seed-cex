import { describe, expect, test } from "bun:test";
import { coinTotal, nodeScanAllowed, txcBalanceSource } from "./txc-balance";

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
  test("audit TF1: only the reader that holds the shared lease may scan the node", () => {
    expect(nodeScanAllowed(true, false)).toBe(true);
    expect(nodeScanAllowed(false, false)).toBe(false);
    expect(nodeScanAllowed(false, true)).toBe(false);
    // No database to ask: this instance's own flag is the only guard left.
    expect(nodeScanAllowed(null, false)).toBe(true);
    expect(nodeScanAllowed(null, true)).toBe(false);
    expect(nodeScanAllowed(true, true)).toBe(false);
  });
});
