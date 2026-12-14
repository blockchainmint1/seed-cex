import { describe, expect, test } from "bun:test";
import { BridgeReadUnavailable, bridgeClaimError, bridgeDestinationRecovery, bridgeDisplayError, bridgeEvidenceState, bridgeFetch, bridgeRead, bridgeReviewTarget, loadBridgeReviewStates, resumeBridgeReview, type BridgeRetryState, type BridgeResumeStage, type BridgeEvidenceState } from "./recovery";

const pending = { ageMinutes: 19.99, confirmations: 0, required: 12, canonical: false, success: null };
describe("BX4/BX7 payment deadline", () => {
  test("mempool and missing payments reach review at 20 minutes", () => {
    expect(bridgeEvidenceState(pending)).toBe("pending");
    expect(bridgeEvidenceState({ ...pending, ageMinutes: 20 })).toBe("review");
    expect(bridgeEvidenceState({ ...pending, ageMinutes: 20, confirmations: null })).toBe("review");
  });
  test("mined payments keep being followed to finality, even beyond 20 minutes", () => {
    expect(bridgeEvidenceState({ ...pending, ageMinutes: 30, confirmations: 11, canonical: true, success: true })).toBe("pending");
    expect(bridgeEvidenceState({ ...pending, ageMinutes: 30, confirmations: 12, success: true })).toBe("pending");
  });
  test("final canonical outcomes require a known outcome", () => {
    expect(bridgeEvidenceState({ ...pending, ageMinutes: 30, confirmations: 12, canonical: true, success: true })).toBe("confirmed");
    expect(bridgeEvidenceState({ ...pending, ageMinutes: 30, confirmations: 12, canonical: true, success: false })).toBe("failed");
    expect(bridgeEvidenceState({ ...pending, ageMinutes: 30, confirmations: 12, canonical: true })).toBe("pending");
  });
});
describe("BX5/BX8 separate durable retries", () => {
  const unavailable = async () => { throw new BridgeReadUnavailable("unavailable"); };
  test("three scheduled retries survive unrelated message changes, fourth needs review", async () => {
    let previous: BridgeRetryState = {};
    for (const delay of [15_000, 30_000, 60_000]) {
      const answer = await bridgeRead("requote", previous, unavailable);
      if (answer.kind !== "retry") throw new Error("expected retry");
      expect(answer.delayMs).toBe(delay);
      expect(answer.error).not.toContain("[bridge-read:");
      previous = answer.readRetry; // unrelated error messages cannot change this state
    }
    expect((await bridgeRead("requote", previous, unavailable)).kind).toBe("review");
  });
  test("a recovered read clears only its own counter", async () => {
    expect(await bridgeRead("burn_receipt", { burn_receipt: 2, requote: 1 }, async () => "receipt")).toEqual({ kind: "ok", value: "receipt", readRetry: { requote: 1 } });
  });
  test("different read stages do not share counters", async () => {
    const answer = await bridgeRead("burn_receipt", { requote: 3 }, unavailable);
    expect(answer.kind === "retry" && answer.delayMs).toBe(15_000);
  });
  test("contract, price and evidence validation failures never become retries", async () => {
    for (const message of ["wrong contract", "price changed", "burn evidence mismatch", "invalid fee response"]) {
      await expect(bridgeRead("requote", {}, async () => { throw new Error(message); })).rejects.toThrow(message);
    }
  });
  test("only network failures and HTTP 408, 429 or 5xx are typed unavailable", async () => {
    for (const status of [408, 429, 500, 503]) await expect(bridgeFetch("https://example.invalid", {}, (async () => new Response(null, { status })) as typeof fetch)).rejects.toBeInstanceOf(BridgeReadUnavailable);
    await expect(bridgeFetch("https://example.invalid", {}, (async () => { throw new TypeError("network"); }) as typeof fetch)).rejects.toBeInstanceOf(BridgeReadUnavailable);
    for (const status of [200, 400, 401, 403]) expect((await bridgeFetch("https://example.invalid", {}, (async () => new Response(null, { status })) as typeof fetch)).status).toBe(status);
  });
});
describe("BX7 read-only review recovery", () => {
  const harness = (states: Partial<Record<"origin" | "destination" | "approve" | "reset", BridgeEvidenceState>>, ready: boolean | { kind: "failed"; error: string } = false, payout: "none" | "pending" | "done" = "none") => {
    const resumed: BridgeResumeStage[] = [];
    const failures: string[] = [];
    let reads = 0;
    return { resumed, failures, get reads() { return reads; }, actions: {
      readStates: async () => { reads++; return states; },
      readyReads: async () => typeof ready === "boolean" ? (ready ? { kind: "ready" as const } : { kind: "retry" as const }) : ready,
      failWithoutBurn: async (error: string) => { failures.push(error); },
      reconcilePayout: async () => payout, resume: async (stage: BridgeResumeStage) => { resumed.push(stage); },
    } };
  };
  test("a timed-out burn that later confirms resumes the original origin stage", async () => {
    expect(bridgeEvidenceState({ ...pending, ageMinutes: 21 })).toBe("review");
    const h = harness({ origin: bridgeEvidenceState({ ...pending, ageMinutes: 40, confirmations: 12, canonical: true, success: true }) });
    expect(await resumeBridgeReview("origin_sent", h.actions)).toBe(true);
    expect(h.resumed).toEqual(["origin_sent"]);
  });
  test("pending or refused burns stay in review without a resume write", async () => {
    for (const state of ["pending", "failed", "review"] as const) {
      const h = harness({ origin: state });
      expect(await resumeBridgeReview("origin_sent", h.actions)).toBe(false);
      expect(h.resumed).toEqual([]);
    }
  });
  test("late reset/approval require successful final evidence and fresh ready checks", async () => {
    const h = harness({ reset: "confirmed", approve: "confirmed" }, true);
    expect(await resumeBridgeReview("ready", h.actions)).toBe(true);
    expect(h.resumed).toEqual(["ready"]);
    expect(await resumeBridgeReview("ready", harness({ approve: "pending" }, true).actions)).toBe(false);
    expect(await resumeBridgeReview("ready", harness({ approve: "confirmed" }, false).actions)).toBe(false);
  });
  test("unavailable-read review without signed evidence resumes only after fresh checks", async () => {
    expect(await resumeBridgeReview("ready", harness({}, true).actions)).toBe(true);
    const unavailable = harness({}, false);
    expect(await resumeBridgeReview("ready", unavailable.actions)).toBe(false);
    expect(unavailable.failures).toEqual([]);
  });
  test("BX9: a finally refused reset or approval ends a no-burn review", async () => {
    for (const kind of ["reset", "approve"] as const) {
      const h = harness({ [kind]: "failed" });
      expect(await resumeBridgeReview("ready", h.actions)).toBe(true);
      expect(h.failures).toEqual([`The ${kind} transaction was refused. No bridge payment was sent.`]);
      expect(h.resumed).toEqual([]);
    }
  });
  test("BX9: changed link, quote or calldata ends a no-burn review", async () => {
    for (const error of ["Your wallet link changed. No bridge payment was sent.", "The bridge route or price changed.", "The approved bridge calldata changed."]) {
      const h = harness({ reset: "confirmed", approve: "confirmed" }, { kind: "failed", error });
      expect(await resumeBridgeReview("ready", h.actions)).toBe(true);
      expect(h.failures).toEqual([error]);
      expect(h.resumed).toEqual([]);
    }
  });
  test("BX9: any saved origin evidence prevents automatic failure and hold release", async () => {
    const h = harness({ origin: "failed", approve: "failed" }, { kind: "failed", error: "The bridge route or price changed." });
    expect(await resumeBridgeReview("ready", h.actions)).toBe(false);
    expect(h.failures).toEqual([]);
    expect(h.resumed).toEqual([]);
  });
  test("interrupted burn receipt read resumes attesting only from a successful final burn", async () => {
    expect(bridgeReviewTarget("attesting", { origin: "confirmed" })).toBe("attesting");
    expect(bridgeReviewTarget("attesting", {})).toBeNull();
  });
  test("confirmed saved mint wins without depending on third-party service availability", async () => {
    const h = harness({ destination: "confirmed" });
    h.actions.reconcilePayout = async () => { throw new Error("offline"); };
    expect(await resumeBridgeReview("destination_sent", h.actions)).toBe(true);
    expect(h.resumed).toEqual(["destination_sent"]);
  });
  test("only verified final third-party payout can resolve a missing reviewed mint", async () => {
    expect(await resumeBridgeReview("destination_sent", harness({ destination: "review" }, false, "done").actions)).toBe(true);
    expect(await resumeBridgeReview("destination_sent", harness({ destination: "review" }, false, "pending").actions)).toBe(false);
    const h = harness({ destination: "review" });
    h.actions.reconcilePayout = async () => { throw new Error("offline"); };
    expect(await resumeBridgeReview("destination_sent", h.actions)).toBe(false);
  });
  test("untagged validation reviews and unknown stages never resume or inspect evidence", async () => {
    for (const stage of [null, "invalid"]) {
      const h = harness({ origin: "confirmed" }, true);
      expect(await resumeBridgeReview(stage, h.actions)).toBe(false);
      expect(h.reads).toBe(0);
      expect(h.resumed).toEqual([]);
    }
  });
});
test("expired signed mint review is not hidden by a nonfinal third-party lookup", async () => {
  expect(await bridgeDestinationRecovery("review", async () => "pending")).toBe("review");
  expect(await bridgeDestinationRecovery("review", async () => { throw new Error("offline"); })).toBe("review");
  expect(await bridgeDestinationRecovery("review", async () => "done")).toBe("done");
});
test("member messages hide old retry markers and retain review explanations", () => {
  expect(bridgeDisplayError("[bridge-read:requote:2] Retrying shortly")).toBe("Retrying shortly");
  expect(bridgeDisplayError("Waiting for confirmation")).toBe("Waiting for confirmation");
  expect(bridgeDisplayError(null)).toBeNull();
  expect(bridgeClaimError("needs_review", "Review reason")).toBe("Review reason");
  expect(bridgeClaimError("ready", "old unrelated error")).toBeNull();
});


describe("BX7 recovery reads only relevant payment evidence", () => {
  test("destination recovery does not depend on origin RPC, and origin ignores approvals", async () => {
    for (const stage of ["destination_sent", "origin_sent", "attesting", "ready"]) {
      const expected = stage === "destination_sent" ? "destination" : "origin";
      const read: string[] = [];
      expect(await loadBridgeReviewStates(stage, async (kind) => {
        read.push(kind);
        if (kind !== expected) throw new Error("unrelated network unavailable");
        return kind;
      }, async () => "confirmed")).toEqual({ [expected]: "confirmed" });
      expect(read).toEqual([expected]);
    }
  });
  test("ready with no saved burn checks approvals in order", async () => {
    const read: string[] = [];
    expect(await loadBridgeReviewStates("ready", async (kind) => { read.push(kind); return kind === "origin" ? null : kind; }, async () => "confirmed")).toEqual({ reset: "confirmed", approve: "confirmed" });
    expect(read).toEqual(["origin", "reset", "approve"]);
  });
  test("unavailable destination evidence may fall back only to a verified final payout", async () => {
    const resumed: string[] = [];
    const actions = { readStates: async () => { throw new Error("destination lookup unavailable"); }, readyReads: async () => ({ kind: "ready" as const }),
      failWithoutBurn: async () => { throw new Error("not a no-burn review"); },
      reconcilePayout: async () => "done" as const, resume: async (stage: BridgeResumeStage) => { resumed.push(stage); } };
    expect(await resumeBridgeReview("destination_sent", actions)).toBe(true);
    expect(resumed).toEqual([]);
    expect(await resumeBridgeReview("origin_sent", actions)).toBe(false);
    expect(await resumeBridgeReview("destination_sent", { ...actions, reconcilePayout: async () => "pending" })).toBe(false);
  });
});
