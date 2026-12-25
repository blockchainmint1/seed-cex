import { expect, test } from "bun:test";
import { buyingSwitchPatch, buyingTileText, competitionQualified, realBuyingAvailable } from "./access";

test("members can execute when their own execution switch is on", () => {
  expect(realBuyingAvailable({ tester: false, membersOn: true, testersOn: false })).toBe(true);
  expect(realBuyingAvailable({ tester: false, membersOn: false, testersOn: true })).toBe(false);
  expect(realBuyingAvailable({ tester: true, membersOn: true, testersOn: false })).toBe(false);
});

test("competition requires at least 100 TSD committed to a live real basket", () => {
  const p = { status: "locked", execute: true, commitTsd: 100, mode: "basket" };
  expect(competitionQualified(p)).toBe(true);
  expect(competitionQualified({ ...p, commitTsd: 99.99 })).toBe(false);
  expect(competitionQualified({ ...p, execute: false })).toBe(false);
  expect(competitionQualified({ ...p, status: "paused" })).toBe(false);
  expect(competitionQualified({ ...p, status: "ended" })).toBe(false);
  expect(competitionQualified({ ...p, mode: "momentum" })).toBe(false);
});
// SEEDS-002: every switch combination, for both audiences.
test("real buying follows the viewer's own group switch in all four combinations", () => {
  for (const membersOn of [false, true]) for (const testersOn of [false, true]) {
    expect(realBuyingAvailable({ tester: false, membersOn, testersOn })).toBe(membersOn);
    expect(realBuyingAvailable({ tester: true, membersOn, testersOn })).toBe(testersOn);
  }
});

test("each group switch writes only its own column; stop-for-everyone writes both off", () => {
  expect(buyingSwitchPatch({ testerExecution: false })).toEqual({ admin_execution_enabled: false });
  expect(buyingSwitchPatch({ memberExecution: true })).toEqual({ execution_enabled: true });
  expect(buyingSwitchPatch({})).toEqual({});
  expect(buyingSwitchPatch({ stopAll: true })).toEqual({ admin_execution_enabled: false, execution_enabled: false });
  // A stop can't be combined into a partial switch-on.
  expect(buyingSwitchPatch({ stopAll: true, memberExecution: true, testerExecution: true })).toEqual({ admin_execution_enabled: false, execution_enabled: false });
});

test("a saved stop, reloaded, leaves both groups without real buying", () => {
  const stored = { admin_execution_enabled: true, execution_enabled: true, ...buyingSwitchPatch({ stopAll: true }) };
  for (const tester of [false, true]) expect(realBuyingAvailable({ tester, membersOn: stored.execution_enabled, testersOn: stored.admin_execution_enabled })).toBe(false);
});

test("the account tile shows the viewer's effective state, never the other group's switch", () => {
  // Tester with the tester switch off and the member switch on: was shown "On".
  const available = realBuyingAvailable({ tester: true, membersOn: true, testersOn: false });
  expect(buyingTileText({ available, livePlans: 2, realPlans: 0 })).toBe("Paper only");
  expect(buyingTileText({ available: true, livePlans: 3, realPlans: 1 })).toBe("Real on 1 of 3");
});
