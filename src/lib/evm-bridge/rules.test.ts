import { describe, expect, test } from "bun:test";
import { EVM_BRIDGE_EXECUTION_OPEN, EVM_BRIDGE_SIGNING_OPEN, LIFI_EXECUTION_OPEN, isEvmBridgeTerminal, nextBridgeAttemptDelayMs, requoteAllowed } from "./rules";

describe("EVM bridge gates", () => {
  test("execution stays closed until independently cleared", () => {
    expect(EVM_BRIDGE_EXECUTION_OPEN).toBe(false);
    expect(EVM_BRIDGE_SIGNING_OPEN).toBe(false);
    expect(LIFI_EXECUTION_OPEN).toBe(false);
  });
  test("fresh minimum can be at most one percent below shown", () => {
    expect(requoteAllowed(1_000_000n, 990_000n)).toBe(true);
    expect(requoteAllowed(1_000_000n, 989_999n)).toBe(false);
    expect(requoteAllowed(0n, 1n)).toBe(false);
  });
  test("retry backoff is bounded and terminal states are explicit", () => {
    expect(nextBridgeAttemptDelayMs(0)).toBe(5_000);
    expect(nextBridgeAttemptDelayMs(99)).toBe(300_000);
    expect(isEvmBridgeTerminal("done")).toBe(true);
    expect(isEvmBridgeTerminal("needs_review")).toBe(false);
  });
});
