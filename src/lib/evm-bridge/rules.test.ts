import { describe, expect, test } from "bun:test";
import { liveGates, lifiPaused, isEvmBridgeTerminal, nextBridgeAttemptDelayMs, requoteAllowed } from "./rules";

describe("EVM bridge gates", () => {
  test("launch (Dec 25 2026): Circle member admission and signing are open, and so is LI.FI", () => {
    expect(liveGates()).toEqual({ memberOpen: true, signingOpen: true, testerOpen: true, lifiOpen: true, lifiTesterOpen: true });
    // The owner's switches decide the gates: early access keeps only the tester opening, off closes it too.
    withPathStates({ bridge_circle: "testers", bridge_lifi: "testers" }, () =>
      expect(liveGates()).toEqual({ memberOpen: false, signingOpen: false, testerOpen: true, lifiOpen: false, lifiTesterOpen: true }));
    withPathStates({ bridge_circle: "off", bridge_lifi: "off" }, () => {
      expect(liveGates()).toEqual({ memberOpen: false, signingOpen: false, testerOpen: false, lifiOpen: false, lifiTesterOpen: false });
      expect(lifiPaused()).toBe(true);
    });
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

import { CIRCLE_TESTER_ONLY, LIFI_TESTER_ONLY, bridgeAdmissionProblem, bridgeSigningProblem } from "./rules";
import { pathStatesForFile } from "@/lib/paths/use-states.test";
import { withPathStates } from "@/lib/paths/state";
pathStatesForFile("open");
const testerOpening = { memberOpen: false, signingOpen: false, testerOpen: true, lifiOpen: false };
describe("tester-only Circle opening", () => {
  test("on the live gates Circle admits members and testers; the tester opening stays as the fallback", () => {
    expect(liveGates().testerOpen).toBe(true);
    expect(bridgeAdmissionProblem("circle", true)).toBeNull();
    expect(bridgeAdmissionProblem("circle", false)).toBeNull();
    expect(bridgeAdmissionProblem("circle", false, testerOpening)).toBe(CIRCLE_TESTER_ONLY);
    expect(CIRCLE_TESTER_ONLY).not.toMatch(/beta/i);
    expect(bridgeAdmissionProblem("lifi", true)).toBeNull();
    expect(bridgeAdmissionProblem("lifi", false)).toBeNull();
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
  test("keeps the previously cleared tester opening", async () => {
    expect(liveGates().lifiTesterOpen).toBe(true);
  });
  test("when opened, only current testers may start or sign LI.FI", () => {
    expect(bridgeAdmissionProblem("lifi", true, lifiTesters)).toBeNull();
    expect(bridgeAdmissionProblem("lifi", false, lifiTesters)).toBe(LIFI_TESTER_ONLY);
    expect(bridgeSigningProblem("lifi", "origin", true, lifiTesters)).toBeNull();
    expect(bridgeSigningProblem("lifi", "approve", false, lifiTesters)).toBe(LIFI_TESTER_ONLY);
  });
});

describe("all-member LI.FI opening, isolated from Circle", () => {
  const lifiMembers = { memberOpen: false, signingOpen: false, testerOpen: true, lifiOpen: true, lifiTesterOpen: true };
  test("ordinary members and testers can start LI.FI on the live gates", () => {
    for (const tester of [false, true]) {
      expect(bridgeAdmissionProblem("lifi", tester)).toBeNull();
      expect(bridgeAdmissionProblem("lifi", tester, lifiMembers)).toBeNull();
    }
    expect(bridgeAdmissionProblem("circle", false, lifiMembers)).toBe(CIRCLE_TESTER_ONLY);
  });
  test("ordinary members can sign LI.FI reset, approval and origin without opening Circle signing", () => {
    for (const kind of ["reset", "approve", "origin"] as const) {
      expect(bridgeSigningProblem("lifi", kind, false)).toBeNull();
      expect(bridgeSigningProblem("lifi", kind, false, lifiMembers)).toBeNull();
      expect(bridgeSigningProblem("circle", kind, false, lifiMembers)).toBe(CIRCLE_TESTER_ONLY);
      expect(bridgeSigningProblem("circle", kind, false)).toBeNull();
    }
  });
  test("removing the tester role cannot stop a LI.FI member before the origin payment", async () => {
    const { bridgeRoleLossProblem } = await import("./rules");
    expect(bridgeRoleLossProblem("lifi", false)).toBeNull();
    expect(bridgeRoleLossProblem("lifi", false, lifiMembers)).toBeNull();
  });
  test("turning off the LI.FI member opening restores tester-only restrictions", () => {
    const pausedMembers = { ...lifiMembers, lifiOpen: false };
    expect(bridgeAdmissionProblem("lifi", false, pausedMembers)).toBe(LIFI_TESTER_ONLY);
    expect(bridgeSigningProblem("lifi", "origin", false, pausedMembers)).toBe(LIFI_TESTER_ONLY);
    expect(bridgeAdmissionProblem("lifi", true, pausedMembers)).toBeNull();
    expect(bridgeSigningProblem("lifi", "origin", true, pausedMembers)).toBeNull();
  });
});

describe("CO1: tester role lost before the burn", () => {
  const circle = { memberOpen: false, signingOpen: false, testerOpen: true, lifiOpen: false, lifiTesterOpen: true };
  test("a current tester keeps going; a former tester's unburned bridge ends", async () => {
    const { bridgeRoleLossProblem } = await import("./rules");
    expect(bridgeRoleLossProblem("circle", true, circle)).toBeNull();
    expect(bridgeRoleLossProblem("lifi", true, circle)).toBeNull();
    expect(bridgeRoleLossProblem("circle", false, circle)).toBe(CIRCLE_TESTER_ONLY);
    expect(bridgeRoleLossProblem("lifi", false, circle)).toBe(LIFI_TESTER_ONLY);
  });
  test("a paused switch is not role loss, and open-to-members never ends a row", async () => {
    const { bridgeRoleLossProblem } = await import("./rules");
    const paused = { memberOpen: false, signingOpen: false, testerOpen: false, lifiOpen: false, lifiTesterOpen: false };
    expect(bridgeRoleLossProblem("circle", false, paused)).toBeNull();
    expect(bridgeRoleLossProblem("lifi", false, paused)).toBeNull();
    const open = { memberOpen: true, signingOpen: true, testerOpen: true, lifiOpen: true, lifiTesterOpen: true };
    expect(bridgeRoleLossProblem("circle", false, open)).toBeNull();
    expect(bridgeRoleLossProblem("lifi", false, open)).toBeNull();
  });
});
