import { expect, test } from "bun:test";
import { confirmedWrappedReceipt, wrapOrderProblem, WRAPPED_SELL_ENABLED } from "./sell-rules";

test("native sell-back stays closed until independent review", () => expect(WRAPPED_SELL_ENABLED).toBe(false));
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