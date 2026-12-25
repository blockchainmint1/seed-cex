import { expect, mock, test } from "bun:test";
import { NATIVE } from "@/lib/dex/venues";
import { TSD_DEX } from "@/lib/dex/swap-rules";
import { TSD_ROUTE_APPROVAL_PAUSE } from "@/lib/xchain/tsd-route";

// These containment tests run only while the pause is on; it was lifted on Dec 25 2026.
const whilePaused = test.skipIf(!TSD_ROUTE_APPROVAL_PAUSE);

let lockCalls = 0;
mock.module("@/lib/set-asides.server", () => ({
  withPocketSpendLock: async () => {
    lockCalls++;
    throw new Error("Reached the spend lock");
  },
}));

whilePaused("DX1: pool swaps with a TSD side stop before their reservation lock", async () => {
  lockCalls = 0;
  const { requestDexSwap } = await import("@/lib/dex/swap.server");
  const input = {
    network: "ethereum" as const,
    tokenIn: TSD_DEX,
    tokenOut: NATIVE,
    amount: "20",
    shownOut: 0.001,
    slippageBps: 100,
  };
  await expect(requestDexSwap("member", true, input)).rejects.toThrow(
    "temporarily paused while owner approval is restored",
  );
  await expect(
    requestDexSwap("member", true, { ...input, tokenIn: NATIVE, tokenOut: TSD_DEX }),
  ).rejects.toThrow("temporarily paused while owner approval is restored");
  expect(lockCalls).toBe(0);
});

whilePaused("DX1: a wrapped buy starting with TSD stops before its reservation lock", async () => {
  lockCalls = 0;
  const { requestWrappedBuy } = await import("@/lib/wrapped-route/chain.server");
  await expect(
    requestWrappedBuy("member", true, { amount: "20", shownOut: 1, slippageBps: 100, coin: "TXC" }),
  ).rejects.toThrow("temporarily paused while owner approval is restored");
  await expect(
    requestWrappedBuy("member", true, { amount: "20", shownOut: 1, slippageBps: 100, coin: "TXC", tokenIn: "TSD" }),
  ).rejects.toThrow("temporarily paused while owner approval is restored");
  expect(lockCalls).toBe(0);
});

whilePaused("HC2: every HYPE/TON chain using TSD stops before its reservation lock", async () => {
  lockCalls = 0;
  const { requestHypeChain } = await import("@/lib/hype-chain/hype-chain.server");
  for (const direction of ["to_hype", "from_hype", "to_ton", "to_ton_usdt"] as const) {
    await expect(requestHypeChain("member", true, {
      direction, via: "tsd", coin: "TSD", amount: "20", shownOut: 1, slippageBps: 100,
    })).rejects.toThrow("temporarily paused while owner approval is restored");
  }
  expect(lockCalls).toBe(0);
});
