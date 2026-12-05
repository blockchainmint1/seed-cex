import { expect, test } from "bun:test";
import { competitionQualified, realBuyingAvailable } from "./access";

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