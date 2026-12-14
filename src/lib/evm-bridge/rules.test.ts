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

import { CIRCLE_TESTER_ONLY, LIFI_TESTER_ONLY, CIRCLE_TESTER_OPEN, bridgeAdmissionProblem, bridgeSigningProblem } from "./rules";
const testerOpening = { memberOpen: false, signingOpen: false, testerOpen: true, lifiOpen: false };
describe("tester-only Circle opening", () => {
  test("open to testers only, as the auditor cleared", () => {
    expect(CIRCLE_TESTER_OPEN).toBe(true);
    expect(bridgeAdmissionProblem("circle", true)).toBeNull();
    expect(bridgeAdmissionProblem("circle", false)).toBe(CIRCLE_TESTER_ONLY);
    expect(bridgeAdmissionProblem("lifi", true)).toBeNull();
    expect(bridgeAdmissionProblem("lifi", false)).not.toBeNull();
  });
  test("only testers may start Circle; LI.FI stays off", () => {
    expect(bridgeAdmissionProblem("circle", true, testerOpening)).toBeNull();
    expect(bridgeAdmissionProblem("circle", false, testerOpening)).toBe(CIRCLE_TESTER_ONLY);
    expect(bridgeAdmissionProblem("lifi", true, testerOpening)).not.toBeNull();
  });
  test("burn needs a current tester, but an admitted mint is never refused", () => {
    expect(bridgeSigningProblem("circle", "origin", true, testerOpening)).toBeNull();
    expect(bridgeSigningProblem("circle", "approve", false, testerOpening)).toBe(CIRCLE_TESTER_ONLY);
    expect(bridgeSigningProblem("circle", "destination", false, testerOpening)).toBeNull();
    expect(bridgeSigningProblem("lifi", "origin", true, testerOpening)).not.toBeNull();
    expect(bridgeSigningProblem("circle", "destination", true)).toBeNull();
  });
});

describe("tester-only LI.FI opening", () => {
  const lifiTesters = { memberOpen: false, signingOpen: false, testerOpen: true, lifiOpen: false, lifiTesterOpen: true };
  test("ships closed", async () => {
    const { LIFI_TESTER_OPEN } = await import("./rules");
    expect(LIFI_TESTER_OPEN).toBe(true);
  });
  test("when opened, only current testers may start or sign LI.FI", () => {
    expect(bridgeAdmissionProblem("lifi", true, lifiTesters)).toBeNull();
    expect(bridgeAdmissionProblem("lifi", false, lifiTesters)).toBe(LIFI_TESTER_ONLY);
    expect(bridgeSigningProblem("lifi", "origin", true, lifiTesters)).toBeNull();
    expect(bridgeSigningProblem("lifi", "approve", false, lifiTesters)).toBe(LIFI_TESTER_ONLY);
  });
});
