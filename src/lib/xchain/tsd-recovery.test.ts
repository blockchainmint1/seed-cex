import { expect, test } from "bun:test";
import { replayTsdBytes, tsdReplayAllowed } from "./tsd-recovery";

const now = Date.parse("2026-12-12T21:00:00Z");
const p = { raw: "original-signed-bytes", txid: "original-hash", orderStatus: "awaiting_deposit", expiresAt: null, lastReplay: null };
test("restart rebroadcasts byte-for-byte without invoking a signer", async () => {
  const submitted: string[] = [];
  await replayTsdBytes(p.raw, async bytes => { submitted.push(bytes); });
  expect(submitted).toEqual(["original-signed-bytes"]);
});
test("expired bridge orders and historical hash-only payments cannot replay", () => {
  expect(tsdReplayAllowed(p, now)).toBe(true);
  expect(tsdReplayAllowed({ ...p, raw: null }, now)).toBe(false);
  expect(tsdReplayAllowed({ ...p, orderStatus: "expired" }, now)).toBe(false);
  expect(tsdReplayAllowed({ ...p, expiresAt: new Date(now + 599_999).toISOString() }, now)).toBe(false);
});
test("recovery uses a ten-minute submission fence", () => {
  expect(tsdReplayAllowed({ ...p, lastReplay: new Date(now - 599_999).toISOString() }, now)).toBe(false);
  expect(tsdReplayAllowed({ ...p, lastReplay: new Date(now - 600_000).toISOString() }, now)).toBe(true);
});