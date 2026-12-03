import { describe, expect, test } from "bun:test";
import { giftSendingAllowed, giftSettingsProblem, WELCOME_GIFT_SATS, WELCOME_GIFT_TXC, WELCOME_GIFT_REVIEWED } from "./rules";

describe("Bobby's new-member TXC fee gift", () => {
  test("each gift is exactly 1 TXC", () => {
    expect(WELCOME_GIFT_TXC).toBe(1);
    expect(WELCOME_GIFT_SATS).toBe(100_000_000);
  });
  test("the sender remains off pending independent review", () => {
    expect(WELCOME_GIFT_REVIEWED).toBe(false);
    expect(giftSendingAllowed({ reviewed: false, configured: true, enabled: true, dailyBudgetTxc: 1000 })).toBe(false);
  });
  test("wallet setup, an admin switch and a positive budget are all required", () => {
    const ready = { reviewed: true, configured: true, enabled: true, dailyBudgetTxc: 1000 };
    expect(giftSendingAllowed(ready)).toBe(true);
    expect(giftSendingAllowed({ ...ready, configured: false })).toBe(false);
    expect(giftSendingAllowed({ ...ready, enabled: false })).toBe(false);
    expect(giftSendingAllowed({ ...ready, dailyBudgetTxc: 0 })).toBe(false);
  });
  test("an admin cannot enable unreviewed or unconfigured gifts", () => {
    expect(giftSettingsProblem(true, 100, false, true)).not.toBeNull();
    expect(giftSettingsProblem(true, 100, true, false)).not.toBeNull();
    expect(giftSettingsProblem(false, 100, false, false)).toBeNull();
  });
  test("budget counts whole 1 TXC gifts, never fractional or negative amounts", () => {
    expect(giftSettingsProblem(false, 1.5, true, true)).not.toBeNull();
    expect(giftSettingsProblem(false, -1, true, true)).not.toBeNull();
    expect(giftSettingsProblem(true, 0, true, true)).not.toBeNull();
  });
});
import { giftReviewActions } from "./rules";
describe("stuck gift review (audit WG1)", () => {
  const now = 10_000_000;
  test("signed gift needing review can only resend its saved bytes", () => {
    expect(giftReviewActions({ status: "needs_review", signed: true, claimedAtMs: now - 1, nowMs: now })).toEqual(["rebroadcast"]);
  });
  test("never-signed gift needing review can only be cancelled", () => {
    expect(giftReviewActions({ status: "needs_review", signed: false, claimedAtMs: now - 1, nowMs: now })).toEqual(["cancel"]);
  });
  test("a gift being signed right now cannot be touched", () => {
    expect(giftReviewActions({ status: "signing", signed: false, claimedAtMs: now - 60_000, nowMs: now })).toEqual([]);
  });
  test("signing stuck over 30 minutes can be cancelled", () => {
    expect(giftReviewActions({ status: "signing", signed: false, claimedAtMs: now - 31 * 60_000, nowMs: now })).toEqual(["cancel"]);
  });
  test("pending, sent and confirmed gifts offer nothing", () => {
    for (const status of ["pending", "sent", "confirmed", "cancelled"]) expect(giftReviewActions({ status, signed: status !== "pending", claimedAtMs: 0, nowMs: now })).toEqual([]);
  });
});
