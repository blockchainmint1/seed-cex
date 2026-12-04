import { describe, expect, test } from "bun:test";
import { resolvedIssueOutcome } from "./resolved-issues";

describe("resolved trade issues", () => {
  test("settled issues are completed", () => { expect(resolvedIssueOutcome("settled")).toBe("Completed"); });
  test("timed-out issues are called off, not completed payments", () => { expect(resolvedIssueOutcome("timed_out")).toBe("Called off"); });
  test("refunded trades are distinguished from completed trades", () => { expect(resolvedIssueOutcome("refunded")).toBe("Refunded"); });
  test("held and unfinished payments never appear resolved", () => {
    for (const status of ["disputed", "matched", "maker_funded", "taker_funded", "both_funded", "released", "arbitrated", "unknown"]) expect(resolvedIssueOutcome(status)).toBeNull();
  });
});