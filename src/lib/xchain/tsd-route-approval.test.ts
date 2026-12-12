import { expect, mock, test } from "bun:test";

mock.module("@/lib/set-asides.server", () => ({
  withPocketSpendLock: async () => { throw new Error("The paused route reached the spend lock"); },
}));

test("QA-0118 containment: a new TSD route stops before locks, reservations or signing", async () => {
  const { startTsdRoute } = await import("./tsd-route.server");
  await expect(startTsdRoute("member", true, { direction: "buy", coin: "BTC", amount: "350", shownOut: 0.0076 }))
    .rejects.toThrow("temporarily paused while owner approval is restored");
});
