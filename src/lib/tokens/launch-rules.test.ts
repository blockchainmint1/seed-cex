import { describe, expect, test } from "bun:test";
import { TOKEN_LAUNCH_LOST_TX_MS, launchLostTxDecision } from "./launch-rules";

const NOW = Date.parse("2026-12-13T01:00:00.000Z");
const sentAgo = (msAgo: number) => new Date(NOW - msAgo).toISOString();

describe("lost token launch transaction", () => {
  test("the network gets six hours before a launch is called lost", () => {
    expect(TOKEN_LAUNCH_LOST_TX_MS).toBe(6 * 3_600_000);
  });

  test("a transaction the node has never seen is rebroadcast while it is still young", () => {
    expect(launchLostTxDecision({ rawTxKnown: false, sentAt: sentAgo(60_000), now: NOW })).toBe("rebroadcast");
    expect(launchLostTxDecision({ rawTxKnown: false, sentAt: sentAgo(TOKEN_LAUNCH_LOST_TX_MS - 1), now: NOW })).toBe("rebroadcast");
  });

  test("a transaction still unknown after the cap is failed instead of resent forever", () => {
    expect(launchLostTxDecision({ rawTxKnown: false, sentAt: sentAgo(TOKEN_LAUNCH_LOST_TX_MS), now: NOW })).toBe("fail");
    expect(launchLostTxDecision({ rawTxKnown: false, sentAt: sentAgo(TOKEN_LAUNCH_LOST_TX_MS + 60_000), now: NOW })).toBe("fail");
  });

  test("a transaction the node can still see is never failed or resent", () => {
    expect(launchLostTxDecision({ rawTxKnown: true, sentAt: sentAgo(TOKEN_LAUNCH_LOST_TX_MS * 10), now: NOW })).toBe("wait");
  });

  test("a launch with no readable send time cannot stay open forever", () => {
    expect(launchLostTxDecision({ rawTxKnown: false, sentAt: null, now: NOW })).toBe("fail");
    expect(launchLostTxDecision({ rawTxKnown: false, sentAt: "not a date", now: NOW })).toBe("fail");
  });
});
