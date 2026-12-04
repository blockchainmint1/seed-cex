import { expect, test } from "bun:test";

test("real Ethereum pool request values ten wTXC on the server and refuses before balances, reservation or approval", () => {
  const script = `
    import { mock } from "bun:test";
    let writes = 0;
    let balanceCalls = 0;
    let price = 0.08;
    let freshRead = false;
    let hasRoute = true;
    mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {
      from: (table) => {
        if (table !== "profiles") { writes++; throw new Error("Unexpected write"); }
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { telegram_verified: true } }) }) }) };
      }, rpc: () => { writes++; throw new Error("Unexpected reservation"); },
    }}));
    mock.module("@/lib/set-asides.server", () => ({ withPocketSpendLock: async (_, f) => f() }));
    mock.module("@/lib/xchain/send.server", () => ({ loadLink: async () => ({ id: "test-link", mode: "access", hasKey: true,
      pockets: ["EVM", "TXC"], addresses: { EVM: "0x" + "12".repeat(20), TXC: "test-pocket" } }) }));
    mock.module("@/lib/dex/market.server", () => ({ tokenMarket: async (_, __, opts) => {
      freshRead = opts?.fresh === true; return price == null ? null : { priceUsd: price };
    }}));
    mock.module("@/lib/dex/quote.server", () => ({
      tokenInfo: async (_, address) => ({ address, symbol: "test-token", decimals: 18 }),
      toUnits: (s, d) => BigInt(s) * 10n ** BigInt(d), fromUnits: (n, d) => Number(n) / 10 ** d,
      quoteRoutes: async () => hasRoute ? [{ venueId: "uniswap-v3-eth", amountOut: 10n ** 18n }] : [],
      quoteExactRoute: async () => { throw new Error("Unexpected execution quote"); },
    }));
    mock.module("@/lib/evm.server", () => ({ evmRpc: async () => { balanceCalls++; throw new Error("Reached balance check"); } }));
    const { ECOSYSTEM_TOKENS } = await import("./src/lib/dex/ecosystem-tokens.ts");
    const token = ECOSYSTEM_TOKENS.find(t => t.symbol === "wTXC");
    if (!token) throw new Error("Missing wTXC");
    const { requestDexSwap } = await import("./src/lib/dex/swap.server.ts");
    const input = { network: "ethereum", tokenIn: token.address, tokenOut: "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
      amount: "10", shownOut: 1, slippageBps: 100 };
    for (const px of [0.08, null, Infinity]) {
      price = px;
      let refused = false;
      try { await requestDexSwap("test-user", true, input); }
      catch(e) { refused = e.message.includes("at least $3"); }
      if (!refused || writes || balanceCalls || !freshRead) throw new Error("Minimum guard did not refuse safely");
    }
    price = 0.3;
    let passed = false;
    try { await requestDexSwap("test-user", true, { ...input, amount: "10" }); }
    catch(e) { passed = e.message === "Reached balance check"; }
    if (!passed || balanceCalls !== 1 || writes !== 0) throw new Error("Exactly $3 did not pass the minimum");
    price = null;
    let overridePassed = false;
    try { await requestDexSwap("test-user", true, { ...input, allowUnknownDollarValue: true }); }
    catch(e) { overridePassed = e.message === "Reached balance check"; }
    if (!overridePassed || balanceCalls !== 2 || writes) throw new Error("Explicit missing dollar override did not retain balance check");
    price = 0.08;
    let knownLowRefused = false;
    try { await requestDexSwap("test-user", true, { ...input, allowUnknownDollarValue: true }); }
    catch(e) { knownLowRefused = e.message.includes("at least $3"); }
    if (!knownLowRefused || balanceCalls !== 2 || writes) throw new Error("Override bypassed a known low value");
    price = null; hasRoute = false;
    let missingRouteRefused = false;
    try { await requestDexSwap("test-user", true, { ...input, allowUnknownDollarValue: true }); }
    catch(e) { missingRouteRefused = e.message.includes("No pool"); }
    if (!missingRouteRefused || balanceCalls !== 2 || writes) throw new Error("Override bypassed the actual pool quote");
  `;
  const r = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe" });
  expect(r.stderr.toString()).toBe("");
  expect(r.exitCode).toBe(0);
});

test("Relay Ethereum requests below $3 or missing a price stop before balance reads and reservation", () => {
  const script = `
    import { mock } from "bun:test";
    let writes = 0;
    let usd = "2.99";
    globalThis.fetch = async () => new Response(JSON.stringify({ steps: [], details: { currencyIn: { amountUsd: usd }, currencyOut: { amountUsd: "8" } } }), { status: 200 });
    mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { telegram_verified: true } }) }) }) }),
      rpc: () => { writes++; throw new Error("Unexpected reservation"); },
    }}));
    mock.module("@/lib/set-asides.server", () => ({ withPocketSpendLock: async (_, f) => f() }));
    mock.module("@/lib/xchain/send.server", () => ({ loadLink: async () => ({ id: "test-link", mode: "access", hasKey: true,
      pockets: ["EVM"], addresses: { EVM: "0x" + "12".repeat(20) } }) }));
    // Quote validation is independently tested; isolate only the request-size gate.
    const rules = await import("./src/lib/relay/rules.ts");
    mock.module("@/lib/relay/rules", () => ({ ...rules, checkRelayQuote: () => ({ outWei: 1n * 10n ** 18n, seconds: 60 }) }));
    mock.module("@/lib/evm.server", () => ({ evmRpc: async () => { throw new Error("Unexpected balance read"); } }));
    const { requestRelaySwap } = await import("./src/lib/relay/relay.server.ts");
    for (const value of ["2.99", undefined, "not-a-price"]) {
      usd = value;
      let refused = false;
      try { await requestRelaySwap("test-user", true, { direction: "to_hype", amount: "0.01", shownOut: 1, slippageBps: 100 }); }
      catch(e) { refused = e.message.includes("at least $3"); }
      if (!refused || writes) throw new Error("Relay minimum failed");
    }
  `;
  const r = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe" });
  expect(r.stderr.toString()).toBe("");
  expect(r.exitCode).toBe(0);
});