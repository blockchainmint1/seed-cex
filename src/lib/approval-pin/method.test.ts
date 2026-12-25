import { describe, expect, test } from "bun:test";
import { pinOpenTo, methodAfterFirstPin, methodChangeNeedsPin, PIN_RESET_HOLD_HOURS, approvalComplete, approvalFactors, canApprove, effectiveMethod, methodChangeProblem, pinLinkFresh, PIN_MAX_TRIES, PIN_LOCK_MINUTES } from "./rules";
import { pathStatesForFile } from "@/lib/paths/use-states.test";
pathStatesForFile("open");

describe("Trade approval choice (Bobby, Dec 1: PIN, Telegram tap, or both)", () => {
  test("each choice asks for exactly its checks on trades and swaps", () => {
    expect(approvalFactors("pin", "order")).toEqual({ pin: true, tap: false });
    expect(approvalFactors("telegram", "order")).toEqual({ pin: false, tap: true });
    expect(approvalFactors("both", "dex_swap")).toEqual({ pin: true, tap: true });
  });
  test("withdrawals follow the member's choice like trades", () => {
    expect(approvalFactors("pin", "withdrawal")).toEqual({ pin: true, tap: false });
    expect(approvalFactors("telegram", "withdrawal")).toEqual({ pin: false, tap: true });
    expect(approvalFactors("both", "withdrawal")).toEqual({ pin: true, tap: true });
  });
  test("launch (Dec 25 2026): any member with a PIN can use it; members without a PIN stay on Telegram", () => {
    expect(pinOpenTo(false)).toBe(true);
    expect(effectiveMethod({ chosen: "pin", tester: false, pinSet: true })).toBe("pin");
    expect(effectiveMethod({ chosen: "both", tester: false, pinSet: false })).toBe("telegram");
    expect(effectiveMethod({ chosen: "both", tester: true, pinSet: false })).toBe("telegram");
    expect(effectiveMethod({ chosen: "pin", tester: true, pinSet: true })).toBe("pin");
    expect(effectiveMethod({ chosen: "junk", tester: true, pinSet: true })).toBe("telegram");
  });
  test("PIN-only members can approve without Telegram; the others need it", () => {
    expect(canApprove("pin", false)).toBe(true);
    expect(canApprove("both", false)).toBe(false);
    expect(canApprove("telegram", true)).toBe(true);
  });
  test("switching needs a PIN for PIN choices and Telegram for tap choices", () => {
    expect(methodChangeProblem({ method: "pin", tester: false, pinSet: true, telegramReady: true })).toBeNull();
    expect(methodChangeProblem({ method: "pin", tester: false, pinSet: false, telegramReady: true })).not.toBeNull();
    expect(methodChangeProblem({ method: "pin", tester: true, pinSet: false, telegramReady: true })).not.toBeNull();
    expect(methodChangeProblem({ method: "both", tester: true, pinSet: true, telegramReady: false })).not.toBeNull();
    expect(methodChangeProblem({ method: "pin", tester: true, pinSet: true, telegramReady: false })).toBeNull();
  });
  test("a PIN is set only within 15 minutes of a wallet link", () => {
    const now = 1_000_000_000;
    expect(pinLinkFresh(now - 60_000, now - 120_000, now)).toBe(true);
    expect(pinLinkFresh(now - 16 * 60_000, now - 17 * 60_000, now)).toBe(false);
    expect(pinLinkFresh(null, now, now)).toBe(false);
  });
  test("both = PIN and tap before the request is approved", () => {
    expect(approvalComplete({ needsPin: true, needsTap: true, pinAt: "x", tapAt: null })).toBe(false);
    expect(approvalComplete({ needsPin: true, needsTap: true, pinAt: "x", tapAt: "y" })).toBe(true);
    expect(approvalComplete({ needsPin: true, needsTap: false, pinAt: "x", tapAt: null })).toBe(true);
  });
  test("5 wrong tries lock the PIN for an hour", () => {
    expect(PIN_MAX_TRIES).toBe(5);
    expect(PIN_LOCK_MINUTES).toBe(60);
  });
  test("audit PA1: once a PIN exists, leaving it needs the PIN; moving to both doesn't", () => {
    expect(methodChangeNeedsPin({ pinSet: true, from: "pin", to: "telegram" })).toBe(true);
    expect(methodChangeNeedsPin({ pinSet: true, from: "both", to: "telegram" })).toBe(true);
    expect(methodChangeNeedsPin({ pinSet: true, from: "both", to: "pin" })).toBe(true);
    expect(methodChangeNeedsPin({ pinSet: true, from: "telegram", to: "both" })).toBe(false);
    expect(methodChangeNeedsPin({ pinSet: false, from: "telegram", to: "both" })).toBe(false);
  });
  test("audit PA2: a forgotten-PIN reset waits 24 hours", () => {
    expect(PIN_RESET_HOLD_HOURS).toBe(24);
  });
  test("audit PA3: a first PIN defaults to both when Telegram is ready", () => {
    expect(methodAfterFirstPin("telegram", true)).toBe("both");
    expect(methodAfterFirstPin("telegram", false)).toBe("pin");
    expect(methodAfterFirstPin("pin", true)).toBe("pin");
  });
});
