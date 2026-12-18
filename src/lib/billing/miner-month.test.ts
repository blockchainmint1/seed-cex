import { expect, test } from "bun:test";
import { activateMinerMonth } from "./miner-month";
import type { MinerMonthStatus } from "./miner-gift";

test("a qualifying miner remains Free until explicitly starting; then exactly 100 MH/s qualifies", async () => {
  let claims = 0;
  const deps = { total: async () => 100, claim: async () => { claims++; return "ok"; } };
  expect(claims).toBe(0);
  expect((await activateMinerMonth("available", deps)).ok).toBe(true);
  expect(claims).toBe(1);
});

test("under 100, missing or invalid mining data never starts the month", async () => {
  for (const total of [99.99, 0, null, NaN, Infinity]) {
    let claims = 0;
    const r = await activateMinerMonth("available", { total: async () => total, claim: async () => { claims++; return "ok"; } });
    expect(r.ok).toBe(false);
    expect(claims).toBe(0);
  }
});

test("a previous gift, no HME membership or unavailable record never queries mining or grants", async () => {
  for (const status of ["used", "no_hme", "unavailable"] as MinerMonthStatus[]) {
    let calls = 0;
    const r = await activateMinerMonth(status, { total: async () => { calls++; return 100; }, claim: async () => { calls++; return "ok"; } });
    expect(r.ok).toBe(false);
    expect(calls).toBe(0);
  }
});

test("a repeated click refused by the atomic claim never reports another gift", async () => {
  const r = await activateMinerMonth("available", { total: async () => 100, claim: async () => "already_used" });
  expect(r.ok).toBe(false);
  expect(r.message).toContain("No extra month");
});