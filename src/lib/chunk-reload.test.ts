import { describe, expect, test } from "bun:test";
import { CHUNK_RELOAD_GAP_MS, chunkReloadDue, chunkReloading, markChunkReloading } from "./chunk-reload";

describe("reload once after a new version", () => {
  const now = 1_800_000_000_000;
  test("first missing page file reloads", () => {
    expect(chunkReloadDue(0, now)).toBe(true);
    expect(chunkReloadDue(Number.NaN, now)).toBe(true);
  });
  test("a second one inside a minute does not reload again", () => {
    expect(chunkReloadDue(now - 1_000, now)).toBe(false);
    expect(chunkReloadDue(now - CHUNK_RELOAD_GAP_MS + 1, now)).toBe(false);
  });
  test("after a minute it may reload again", () => {
    expect(chunkReloadDue(now - CHUNK_RELOAD_GAP_MS, now)).toBe(true);
  });
  test("a stored time in the future is not trusted", () => {
    expect(chunkReloadDue(now + 5_000, now)).toBe(true);
  });
  test("the error screen and log are quiet only once a reload has started", () => {
    expect(chunkReloading()).toBe(false);
    markChunkReloading();
    expect(chunkReloading()).toBe(true);
  });
});
