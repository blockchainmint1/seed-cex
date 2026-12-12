import { expect, test } from "bun:test";

test("a view-only linked wallet cannot create a swap or request approval", () => {
  const script = `
    import { mock } from "bun:test";
    process.env["WTXC_SECRET"] = "unit-test-only";
    let readsOrWrites = 0;
    const forbidden = () => { readsOrWrites++; throw new Error("Unexpected access"); };
    mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: forbidden, rpc: forbidden } }));
    mock.module("@/lib/set-asides.server", () => ({ withPocketSpendLock: async (_, run) => run() }));
    mock.module("@/lib/xchain/send.server", () => ({ loadLink: async () => ({ mode: "approve", hasKey: false,
      addresses: { EVM: "0x" + "12".repeat(20), TXC: "unit-test-pocket" } }) }));
    const { requestWrappedBuy } = await import("./src/lib/wrapped-route/chain.server.ts");
    let refused = false;
    try { await requestWrappedBuy("unit-test-member", true, { amount: "10", shownOut: 100, slippageBps: 100, tokenIn: "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" }); }
    catch (e) { refused = true; console.log(e.message); }
    if (!refused || readsOrWrites !== 0) throw new Error("View-only pocket must stop before any swap or approval access");
  `;
  const result = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe" });
  expect(result.exitCode).toBe(0);
  expect(result.stderr.toString()).toBe("");
});

test("full request rejects an ETH shortfall or unreadable balance before reserving a swap or requesting a tap", () => {
  // Isolate mocks from other suites and never use real credentials or networking.
  const script = `
    import { mock } from "bun:test";
    process.env["WTXC_SECRET"] = "unit-test-only";
    let writes = 0;
    let eth = 546_000_000_000_000n;
    const failWrite = () => { writes++; throw new Error("Unexpected write"); };
    mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {
      from: (table) => {
        if (table !== "profiles") return failWrite();
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { telegram_verified: true } }) }) }) };
      }, rpc: failWrite,
    } }));
    mock.module("@/lib/set-asides.server", () => ({ withPocketSpendLock: async (_, run) => run(), pocketSpendProblem: async () => null }));
    mock.module("@/lib/xchain/send.server", () => ({ loadLink: async () => ({ id: "test-link", mode: "access", hasKey: true,
      addresses: { EVM: "0x" + "12".repeat(20), TXC: "unit-test-pocket" } }) }));
    mock.module("@/lib/xchain/tsd-route.server", () => ({ freeTsdFor: async () => 100 }));
    mock.module("@/lib/xchain/tsd-bridge.server", () => ({ tsdBridgeConfigured: () => true,
      bridgeSettings: async () => ({ live: true, minAmount: 10, maxAmount: 100000, redeemFeeBps: 0 }) }));
    mock.module("@/lib/dex/quote.server", () => ({
      toUnits: (v, d) => BigInt(v) * 10n ** BigInt(d), fromUnits: (v, d) => Number(v) / 10 ** d,
      quoteRoutes: async () => [{ amountOut: 20_000_000_000n, venueName: "test-pool", kind: "v3", path: ["USDC", "wTXC"] }],
    }));
    mock.module("@/lib/dex/swap.server", () => ({
      dexBalanceOf: async (_, token) => token === "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" ? eth : 100_000_000n,
      dexNetworkFees: async () => ({ maxFeePerGas: 1_000_000_000n, maxPriorityFeePerGas: 50_000_000n }),
      dexCoinInfo: async (_, address) => ({ address, symbol: "USDC", decimals: 6 }) }));
    mock.module("@/lib/dex/market.server", () => ({ tokenMarket: async () => ({ priceUsd: 1 }) }));
    const { requestWrappedBuy } = await import("./src/lib/wrapped-route/chain.server.ts");
    for (const balance of [546_000_000_000_000n, null]) {
      eth = balance;
      let message = "";
      try { await requestWrappedBuy("unit-test-member", true, { amount: "20", shownOut: 200, slippageBps: 100, tokenIn: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" }); }
      catch (e) { message = e instanceof Error ? e.message : String(e); }
      if (balance === null ? !message.includes("Couldn't check your ETH") : !message.includes("final wTXC transfer")) {
        throw new Error("Wrong request result: " + message);
      }
      if (writes !== 0) throw new Error("Shortfall must not create a swap or approval");
    }
  `;
  const result = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe" });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
});