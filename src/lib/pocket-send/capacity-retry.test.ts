import { describe, expect, test } from "bun:test";
import { keepApprovalForCapacityRetry } from "./capacity-retry";
import { secondSendFailure } from "../settle/confirm-rules";

describe("held-trade capacity contention", () => {
  const refusal = new Error("Some TXC coins are already committed to another payment. Nothing was sent.");
  test("a withdrawal's live TXC reservation keeps the unpaid TSD side's original approval for the next check", () => {
    expect(keepApprovalForCapacityRetry(refusal, false)).toBe(true);
    expect(secondSendFailure(refusal.message, 60_000)).toBe("retry");
  });
  test("the same exception applies to other exact capacity assets, not just TSD fees", () => {
    expect(keepApprovalForCapacityRetry(new Error("Some ETH.USDC-0XA0B8 coins are already committed to another payment. Nothing was sent."), false)).toBe(true);
  });
  test("saved evidence stays with the watcher, never an unsigned retry", () => {
    expect(keepApprovalForCapacityRetry(refusal, true)).toBe(false);
  });
  test("uncertain sends and unrelated refusals never preserve approval through this exception", () => {
    for (const message of ["fetch failed", "timeout", "Insufficient TXC", "This send hasn't been approved in Telegram (or the approval ended). Nothing was sent.", "Some TXC coins are already committed to another payment."]) {
      expect(keepApprovalForCapacityRetry(new Error(message), false)).toBe(false);
    }
    expect(keepApprovalForCapacityRetry(refusal.message, false)).toBe(false);
  });
  test("contention still reaches the team after the existing retry window", () => {
    expect(secondSendFailure(refusal.message, 7 * 60 * 60_000)).toBe("dispute");
  });
});