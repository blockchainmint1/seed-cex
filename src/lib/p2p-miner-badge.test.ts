import { describe, expect, test } from "bun:test";
import { MINER_BADGE_DOWN_MS, MINER_BADGE_FETCH_MS, MINER_BADGE_WAIT_MS, minerLookupPaused } from "./p2p-miner-badge";

describe("miner badge lookup timing (audit MB1)", () => {
  test("a page waits far less than the old 8 seconds", () => {
    expect(MINER_BADGE_WAIT_MS).toBeLessThanOrEqual(2_000);
    expect(MINER_BADGE_FETCH_MS).toBeLessThan(8_000);
  });
  test("after a failure no lookup starts for two minutes, then resumes", () => {
    const failedAt = 1_000_000;
    const until = failedAt + MINER_BADGE_DOWN_MS;
    expect(minerLookupPaused(failedAt + 1, until)).toBe(true);
    expect(minerLookupPaused(until - 1, until)).toBe(true);
    expect(minerLookupPaused(until, until)).toBe(false);
    expect(minerLookupPaused(failedAt, 0)).toBe(false);
  });
});
