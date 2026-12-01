import { describe, expect, test } from "bun:test";
import { canChoosePin, PIN_DIGITS, PIN_EXECUTION_ENABLED, pinProblem } from "./rules";
import { hashPin, PIN_HASH_ITERATIONS } from "./hash.server";
import { makeIntent, readIntent, proofUsable } from "../step-up/rules";

describe("Seeds PIN setup (Bobby, Dec 1)", () => {
  test("skipping Telegram offers PIN enrollment; connecting Telegram does not", () => {
    expect(canChoosePin(false)).toBe(true);
    expect(canChoosePin(true)).toBe(false);
  });
  test("a saved PIN cannot approve any trade, send or withdrawal in this enrollment phase", () => {
    expect(PIN_EXECUTION_ENABLED).toBe(false);
  });
  test("six digits as text, including a leading zero", () => {
    expect(PIN_DIGITS).toBe(6);
    expect(pinProblem("048271")).toBeNull();
    expect(pinProblem("482719")).toBeNull();
    for (const bad of [482719, "48271", "4827191", "48x719", " 482719", null]) expect(pinProblem(bad)).not.toBeNull();
  });
  test("repeating and sequential PINs are refused", () => {
    for (const bad of ["111111", "121212", "123123", "123456", "987654", "789012"]) expect(pinProblem(bad)).not.toBeNull();
  });
  test("hash is deterministic only for the same member, pepper and salt; plaintext never returned", async () => {
    const pepper = "test-only-pepper-".repeat(5);
    const h = await hashPin("482719", "test-member", pepper, "ab".repeat(32));
    expect(PIN_HASH_ITERATIONS).toBe(100_000);
    expect(h.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.keys(h).sort()).toEqual(["hash", "salt", "scheme"]);
    expect(await hashPin("482719", "test-member", pepper, h.salt)).toEqual(h);
    expect((await hashPin("482718", "test-member", pepper, h.salt)).hash).not.toBe(h.hash);
    expect((await hashPin("482719", "other-member", pepper, h.salt)).hash).not.toBe(h.hash);
    expect((await hashPin("482719", "test-member", "other-pepper-".repeat(6), h.salt)).hash).not.toBe(h.hash);
    const fresh = await hashPin("482719", "test-member", pepper);
    expect(fresh.salt).not.toBe(h.salt);
    expect(fresh.hash).not.toBe(h.hash);
  });
  test("missing or malformed hash protection refuses enrollment", async () => {
    await expect(hashPin("482719", "user", "")).rejects.toThrow("unavailable");
    await expect(hashPin("482719", "user", "x".repeat(64), "invalid")).rejects.toThrow("unavailable");
  });
  test("PIN confirmation is isolated from link/chat/factor changes and cannot replay used proofs", async () => {
    const now = 1_800_000_000_000;
    const t = await makeIntent("test-only", "user", "approval_pin", now);
    expect(await readIntent("test-only", t, "user", "approval_pin", now + 1)).toBe(now);
    expect(await readIntent("test-only", t, "other", "approval_pin", now + 1)).toBeNull();
    expect(await readIntent("test-only", t, "user", "telegram_unlink", now + 1)).toBeNull();
    expect(proofUsable({ status: "approved", purpose: "key_link", expiresMs: now + 1 }, "approval_pin", now)).toBe(false);
    expect(proofUsable({ status: "used", purpose: "approval_pin", expiresMs: now + 1 }, "approval_pin", now)).toBe(false);
    expect(proofUsable({ status: "approved", purpose: "approval_pin", expiresMs: now }, "approval_pin", now)).toBe(false);
  });
});