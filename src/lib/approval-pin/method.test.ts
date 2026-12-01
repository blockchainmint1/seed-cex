import { describe, expect, test } from "bun:test";
import { approvalComplete, approvalFactors, canApprove, effectiveMethod, methodChangeProblem, pinLinkFresh, PIN_MAX_TRIES, PIN_LOCK_MINUTES } from "./rules";

describe("Trade approval choice (Bobby, Dec 1: PIN, Telegram tap, or both)", () => {
  test("each choice asks for exactly its checks on trades and swaps", () => {
    expect(approvalFactors("pin", "order")).toEqual({ pin: true, tap: false });
    expect(approvalFactors("telegram", "order")).toEqual({ pin: false, tap: true });
    expect(approvalFactors("both", "dex_swap")).toEqual({ pin: true, tap: true });
  });
  test("withdrawals always keep the Telegram tap", () => {
    expect(approvalFactors("pin", "withdrawal")).toEqual({ pin: false, tap: true });
    expect(approvalFactors("both", "withdrawal")).toEqual({ pin: true, tap: true });
  });
  test("non-testers and members without a PIN stay on Telegram", () => {
    expect(effectiveMethod({ chosen: "pin", tester: false, pinSet: true })).toBe("telegram");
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
    expect(methodChangeProblem({ method: "pin", tester: false, pinSet: true, telegramReady: true })).not.toBeNull();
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
});
