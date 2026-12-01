import { describe, expect, test } from "bun:test";
import { amountToUnits, bridgeOrderProblem, isWrappedTerminal, unitsToAmount, unwrapUnits } from "./chain-rules";

describe("wrapped chain rules", () => {
  test("hands on exactly what step 1 delivered, only when the pocket holds it", () => {
    expect(unwrapUnits(10_000_000_000n, 12_000_000_000n)).toBe(10_000_000_000n);
    expect(unwrapUnits(10_000_000_000n, 9_000_000_000n)).toBeNull();
    expect(unwrapUnits(100n, 1_000n)).toBeNull();
    expect(unwrapUnits(null, 1_000n)).toBeNull();
  });
  test("amount strings round-trip exactly", () => {
    expect(unitsToAmount(10_000_000_000n)).toBe("100.00000000");
    expect(unitsToAmount(1n)).toBe("0.00000001");
    expect(amountToUnits("100.00000000")).toBe(10_000_000_000n);
    expect(amountToUnits("1e3")).toBeNull();
    expect(amountToUnits("0.123456789")).toBeNull();
  });
  const ok = { depositAddress: "0x" + "ab".repeat(20), depositChain: "eth", expectedOut: "100.00000000", status: "awaiting_deposit", expiresAt: new Date(10_000_000).toISOString() };
  test("pays only a 0% open order on Ethereum", () => {
    expect(bridgeOrderProblem(ok, 10_000_000_000n, 0)).toBeNull();
    expect(bridgeOrderProblem({ ...ok, expectedOut: "95.00000000" }, 10_000_000_000n, 0)).toMatch(/0%/);
    expect(bridgeOrderProblem({ ...ok, depositAddress: "Tq6cQ1gMj7RHCMe8h1V79ZQ9p14yRSKJs6" }, 10_000_000_000n, 0)).toMatch(/Ethereum/);
    expect(bridgeOrderProblem({ ...ok, depositChain: "txc" }, 10_000_000_000n, 0)).toMatch(/wrong network/);
    expect(bridgeOrderProblem({ ...ok, status: "paid" }, 10_000_000_000n, 0)).toMatch(/waiting/);
    expect(bridgeOrderProblem(ok, 10_000_000_000n, 10_000_000)).toMatch(/expire/);
  });
  test("terminal states", () => {
    expect(isWrappedTerminal("done")).toBe(true);
    expect(isWrappedTerminal("unwrapping")).toBe(false);
  });
});
