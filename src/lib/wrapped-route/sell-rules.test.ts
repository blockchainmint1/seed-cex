import { describe, expect, test } from "bun:test";
import { confirmedWrappedReceipt, wrapOrderProblem, WRAPPED_SELL_ENABLED } from "./sell-rules";

test("native sell-back is enabled (Dec 25 2026, owner instruction)", () => expect(WRAPPED_SELL_ENABLED).toBe(true));
test("a native wrap must have the exact zero-fee amount and native network", () => {
  const o = { depositAddress: "T" + "a".repeat(33), depositChain: "txc", expectedOut: "100.00000000", status: "awaiting_deposit", expiresAt: new Date(200000).toISOString() };
  expect(wrapOrderProblem("TXC", o, 10000000000n, 0)).toBeNull();
  expect(wrapOrderProblem("TXC", { ...o, expectedOut: "99.00000000" }, 10000000000n, 0)).not.toBeNull();
  expect(wrapOrderProblem("TXC", { ...o, depositChain: "ethereum" }, 10000000000n, 0)).not.toBeNull();
  expect(wrapOrderProblem("TXC", { ...o, expiresAt: new Date(60000).toISOString() }, 10000000000n, 0)).not.toBeNull();
});
test("only an exact successful wrapped-token receipt after two blocks can start the sale", () => {
  const p = { status: "0x1", confirmations: 2, amountsToPocket: [100n], expected: 100n };
  expect(confirmedWrappedReceipt(p)).toBe(true);
  expect(confirmedWrappedReceipt({ ...p, confirmations: 1 })).toBe(false);
  expect(confirmedWrappedReceipt({ ...p, status: "0x0" })).toBe(false);
  expect(confirmedWrappedReceipt({ ...p, amountsToPocket: [99n] })).toBe(false);
});
import { sameWrapOrder, rebroadcastDue } from "./sell-rules";
describe("NS1 second read", () => {
  const o = { id: "a", depositAddress: "T111", depositChain: "TXC", expectedOut: "1.0" };
  test("same order passes", () => expect(sameWrapOrder(o, { ...o, depositChain: "txc" })).toBeNull());
  test("changed address refused", () => expect(sameWrapOrder(o, { ...o, depositAddress: "T222" })).not.toBeNull());
  test("changed amount refused", () => expect(sameWrapOrder(o, { ...o, expectedOut: "0.9" })).not.toBeNull());
  test("no answer refused", () => expect(sameWrapOrder(o, null)).not.toBeNull());
});
describe("NS2 rebroadcast timing", () => {
  const now = Date.parse("2026-12-05T02:00:00Z");
  test("waits 10 minutes", () => expect(rebroadcastDue("2026-12-05T01:55:00Z", now)).toBe(false));
  test("due after 10 minutes", () => expect(rebroadcastDue("2026-12-05T01:50:00Z", now)).toBe(true));
});

describe("NS3 send give-up", () => {
  const { sellSendGaveUp } = require("./sell-rules");
  const t0 = Date.parse("2026-12-05T12:00:00Z");
  test("keeps trying for 30 minutes", () => expect(sellSendGaveUp("2026-12-05T12:00:00Z", t0 + 29 * 60_000)).toBe(false));
  test("gives up after 30 minutes", () => expect(sellSendGaveUp("2026-12-05T12:00:00Z", t0 + 30 * 60_000)).toBe(true));
});
