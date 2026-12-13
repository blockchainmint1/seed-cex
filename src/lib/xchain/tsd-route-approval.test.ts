import { expect, mock, test } from "bun:test";

mock.module("@/lib/set-asides.server", () => ({
  withPocketSpendLock: async () => { throw new Error("The paused route reached the spend lock"); },
}));

test("QA-0118 containment: non-testers and every compound route stop before locks, reservations or signing", async () => {
  const { startTsdRoute } = await import("./tsd-route.server");
  const input = { direction: "buy" as const, coin: "BTC", amount: "350", shownOut: 0.0076 };
  await expect(startTsdRoute("member", false, input)).rejects.toThrow("temporarily paused while owner approval is restored");
  for (const opts of [{ parentId: "parent" }, { aiMoveId: "move" }, { dexSwapId: "pool" }]) {
    await expect(startTsdRoute("member", true, input, opts)).rejects.toThrow("temporarily paused while owner approval is restored");
  }
});

test("funded-test opening: a direct tester start reaches only the spend-lock boundary", async () => {
  const { startTsdRoute } = await import("./tsd-route.server");
  await expect(startTsdRoute("member", true, { direction: "buy", coin: "BTC", amount: "350", shownOut: 0.0076 }))
    .rejects.toThrow("The paused route reached the spend lock");
});
