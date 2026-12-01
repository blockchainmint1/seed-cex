import { describe, expect, test } from "bun:test";
import { amountToUnits, bridgeOrderProblem, isWrappedTerminal, unitsToAmount, unwrapUnits, wrappedBuyGasUnits, WRAPPED_UNWRAP_GAS_UNITS } from "./chain-rules";
import { feeNeedWei, feeProblem } from "@/lib/dex/swap-rules";

describe("wrapped chain rules", () => {
  test("budgets the final 65,000-unit send with 20% sender margin and both approval steps", () => {
    expect(WRAPPED_UNWRAP_GAS_UNITS).toBe(78_000n);
    expect(wrappedBuyGasUnits("v3", 1)).toBe(498_000n);
    expect(wrappedBuyGasUnits("v2", 2)).toBe(548_000n);
  });
  test("refuses ETH enough for the pool alone but short of the complete route", () => {
    const needWei = feeNeedWei("ethereum", wrappedBuyGasUnits("v3", 1), 1_000_000_000n);
    expect(needWei).toBe(647_400_000_000_000n);
    expect(feeProblem("ethereum", { needWei, haveWei: 546_000_000_000_000n, valueWei: 0n })).not.toBeNull();
    expect(feeProblem("ethereum", { needWei, haveWei: needWei - 1n, valueWei: 0n })).not.toBeNull();
    expect(feeProblem("ethereum", { needWei, haveWei: needWei, valueWei: 0n })).toBeNull();
  });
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

import { WRAPPED_NATIVES, bridgeUnitsFor, tokenUnitsFor, unwrapBridgeUnits, wrappedCoinClosed } from "./chain-rules";
describe("one-tap ISK and ZCU", () => {
  test("ISK and ZCU stay closed until their bridges are fixed and audited; TXC is open", () => {
    expect(wrappedCoinClosed("TXC")).toBeNull();
    expect(wrappedCoinClosed("ISK")).not.toBeNull();
    expect(wrappedCoinClosed("ZCU")).not.toBeNull();
  });
  test("wZCU's 18 decimals settle at 8: the leftover dust stays in the pocket, never more than step 1 delivered", () => {
    const got = 12_345_678_901_234_567_890n; // 12.34567890123456789 wZCU
    const b = bridgeUnitsFor("ZCU", got)!;
    expect(b).toBe(1_234_567_890n);
    expect(tokenUnitsFor("ZCU", b)).toBe(12_345_678_900_000_000_000n);
    expect(tokenUnitsFor("ZCU", b) <= got).toBe(true);
  });
  test("ISK needs at least 10 ISK (the bridge minimum)", () => {
    expect(bridgeUnitsFor("ISK", 999_999_999n)).toBeNull();
    expect(bridgeUnitsFor("ISK", 1_000_000_000n)).toBe(1_000_000_000n);
    expect(WRAPPED_NATIVES.ISK.pocket).toBe("ISK");
    expect(WRAPPED_NATIVES.ZCU.pocket).toBe("EVM");
  });
  test("step 2 refuses when the pocket no longer holds what step 1 delivered", () => {
    expect(unwrapBridgeUnits("ISK", 2_000_000_000n, 1_999_999_999n)).toBeNull();
    expect(unwrapBridgeUnits("ISK", 2_000_000_000n, 5_000_000_000n)).toBe(2_000_000_000n);
  });
});
