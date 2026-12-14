import { describe, expect, test } from "bun:test";
import { BridgeReadUnavailable, bridgeClaimError, bridgeDestinationRecovery, bridgeEvidenceState, bridgeFetch, bridgeRead, isBridgeReadRetry } from "./recovery";

const pending = { ageMinutes: 19.99, confirmations: 0, required: 12, canonical: false, success: null };
describe("BX4 bounded signed-payment recovery", () => {
  test("mempool pending moves to review at 20 minutes, not a terminal release", () => {
    expect(bridgeEvidenceState(pending)).toBe("pending");
    expect(bridgeEvidenceState({ ...pending, ageMinutes: 20 })).toBe("review");
  });
  test("missing and partially confirmed transactions also have a review deadline", () => {
    expect(bridgeEvidenceState({ ...pending, ageMinutes: 20, confirmations: null })).toBe("review");
    expect(bridgeEvidenceState({ ...pending, ageMinutes: 20, confirmations: 11, canonical: true, success: true })).toBe("review");
  });
  test("final canonical outcomes take precedence over the deadline", () => {
    expect(bridgeEvidenceState({ ...pending, ageMinutes: 30, confirmations: 12, canonical: true, success: true })).toBe("confirmed");
    expect(bridgeEvidenceState({ ...pending, ageMinutes: 30, confirmations: 12, canonical: true, success: false })).toBe("failed");
    expect(bridgeEvidenceState({ ...pending, ageMinutes: 30, confirmations: 12, success: true })).toBe("review");
  });
});
describe("BX5 durable unavailable-read retries", () => {
  const unavailable = async () => { throw new BridgeReadUnavailable("unavailable"); };
  test("three scheduled retries survive separate worker calls, fourth goes to review", async () => {
    let previous: string | null = null;
    for (const delay of [15_000, 30_000, 60_000]) {
      const answer = await bridgeRead("requote", previous, unavailable);
      expect(answer.kind).toBe("retry");
      if (answer.kind !== "retry") throw new Error("expected retry");
      expect(answer.delayMs).toBe(delay);
      expect(isBridgeReadRetry(answer.error)).toBe(true);
      previous = answer.error;
    }
    expect((await bridgeRead("requote", previous, unavailable)).kind).toBe("review");
  });
  test("a recovered read returns its value without re-approval or signing", async () => {
    const retry = await bridgeRead("burn_receipt", null, unavailable);
    if (retry.kind !== "retry") throw new Error("expected retry");
    expect(await bridgeRead("burn_receipt", retry.error, async () => ({ canonical: true }))).toEqual({ kind: "ok", value: { canonical: true } });
  });
  test("stage changes start their own counter and unrelated errors do not count", async () => {
    const answer = await bridgeRead("burn_receipt", "[bridge-read:requote:3] unavailable", unavailable);
    expect(answer.kind === "retry" && answer.delayMs).toBe(15_000);
    expect(isBridgeReadRetry("contract mismatch")).toBe(false);
  });
  test("contract, price and evidence validation failures never become retries", async () => {
    for (const message of ["wrong contract", "price changed", "burn evidence mismatch", "invalid fee response"]) {
      await expect(bridgeRead("requote", null, async () => { throw new Error(message); })).rejects.toThrow(message);
    }
  });
  test("only network failures and HTTP 408, 429 or 5xx are typed unavailable", async () => {
    for (const status of [408, 429, 500, 503]) {
      await expect(bridgeFetch("https://example.invalid", {}, (async () => new Response(null, { status })) as typeof fetch)).rejects.toBeInstanceOf(BridgeReadUnavailable);
    }
    await expect(bridgeFetch("https://example.invalid", {}, (async () => { throw new TypeError("network"); }) as typeof fetch)).rejects.toBeInstanceOf(BridgeReadUnavailable);
    for (const status of [200, 400, 401, 403]) {
      expect((await bridgeFetch("https://example.invalid", {}, (async () => new Response(null, { status })) as typeof fetch)).status).toBe(status);
    }
  });
});


describe("BX4 destination deadline is not hidden by third-party recovery", () => {
  test("expired signed mint stays in review on nonfinal third-party mint or lookup error", async () => {
    expect(await bridgeDestinationRecovery("review", async () => "pending")).toBe("review");
    expect(await bridgeDestinationRecovery("review", async () => { throw new Error("RPC offline"); })).toBe("review");
    expect(await bridgeDestinationRecovery("review", async () => "none")).toBe("review");
  });
  test("only a verified final payout overrides the expired signed-payment deadline", async () => {
    expect(await bridgeDestinationRecovery("review", async () => "done")).toBe("done");
    expect(await bridgeDestinationRecovery("failed", async () => "pending")).toBe("pending");
  });
});


test("later claims preserve exhausted-retry and signed-deadline review reasons", async () => {
  const exhausted = await bridgeRead("requote", "[bridge-read:requote:3] unavailable", async () => { throw new BridgeReadUnavailable("unavailable"); });
  if (exhausted.kind !== "review") throw new Error("expected review");
  for (const reason of [exhausted.error, "The origin transaction has not reached final confirmation within 20 minutes."]) {
    let stored: string | null = reason;
    for (let poll = 0; poll < 3; poll++) stored = bridgeClaimError("needs_review", stored);
    expect(stored).toBe(reason);
  }
  expect(bridgeClaimError("ready", "[bridge-read:requote:2] unavailable")).toBe("[bridge-read:requote:2] unavailable");
  expect(bridgeClaimError("ready", "old unrelated error")).toBeNull();
});
