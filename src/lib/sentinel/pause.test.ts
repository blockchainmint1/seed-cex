import { describe, expect, test } from "bun:test";
import { SENTINEL_PAUSE_MESSAGE, SENTINEL_PAUSE_UNKNOWN, liftNoteProblem, pauseProblem, relayStep } from "./pause";

describe("Sentinel trading pause", () => {
  test("open trading: no refusal", () => {
    expect(pauseProblem({ ok: true, open: [] })).toBeNull();
  });
  test("any open pause refuses, with a message that names no cutoff or key", () => {
    const p = pauseProblem({ ok: true, open: [{ incidentId: "abc123", noticeType: "sentinel.sever", pausedAt: "2026-12-30T00:00:00Z" }] });
    expect(p).toBe(SENTINEL_PAUSE_MESSAGE);
    expect(p).not.toMatch(/abc123|sentinel|key|AWS/i);
  });
  test("a failed read refuses rather than guessing trading is open", () => {
    expect(pauseProblem({ ok: false })).toBe(SENTINEL_PAUSE_UNKNOWN);
  });
});

describe("what the alarm page does with a recorded notice", () => {
  test("first delivery sends and marks; only sent-and-marked answers 200", () => {
    expect(relayStep("relay")).toEqual({ send: true, markAfter: true, okStatus: 200, failStatus: 503 });
  });
  test("a delivery while another is sending sends nothing and asks to be delivered again", () => {
    expect(relayStep("busy")).toEqual({ send: false, status: 503 });
  });
  test("a repeated delivery after the message went out sends nothing", () => {
    expect(relayStep("done")).toEqual({ send: false, status: 200 });
  });
  test("recording failed: the team is still told, nothing is marked, and delivery is asked for again", () => {
    expect(relayStep(null)).toEqual({ send: true, markAfter: false, okStatus: 200, failStatus: 503 });
  });
});

describe("lifting the pause", () => {
  test("needs a real reason", () => {
    expect(liftNoteProblem("")).not.toBeNull();
    expect(liftNoteProblem("   ok    ")).not.toBeNull();
    expect(liftNoteProblem("x".repeat(501))).not.toBeNull();
    expect(liftNoteProblem("All-clear given in AWS, keys re-enabled and tested.")).toBeNull();
  });
});
