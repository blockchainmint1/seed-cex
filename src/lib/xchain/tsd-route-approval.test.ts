import { expect, mock, test } from "bun:test";

mock.module("@/lib/set-asides.server", () => ({
  withPocketSpendLock: async () => { throw new Error("Test boundary: spend lock reached"); },
}));

// The tsd_compound path is off as shipped, so this runs against the default switches.
test("QA-0118 containment: every compound route stops before locks, reservations or signing", async () => {
  const { startTsdRoute } = await import("./tsd-route.server");
  const input = { direction: "buy" as const, coin: "BTC", amount: "350", shownOut: 0.0076 };
  for (const opts of [{ parentId: "parent" }, { aiMoveId: "move" }, { dexSwapId: "pool" }]) {
    await expect(startTsdRoute("member", true, input, opts)).rejects.toThrow("temporarily paused while owner approval is restored");
    await expect(startTsdRoute("member", false, input, opts)).rejects.toThrow("temporarily paused while owner approval is restored");
  }
});

test("RO1: direct tester and non-tester starts reach only the spend-lock boundary", async () => {
  const { startTsdRoute } = await import("./tsd-route.server");
  const input = { direction: "buy" as const, coin: "BTC", amount: "350", shownOut: 0.0076 };
  for (const tester of [false, true]) {
    await expect(startTsdRoute("member", tester, input)).rejects.toThrow("Test boundary: spend lock reached");
  }
});
