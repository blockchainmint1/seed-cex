import { describe, expect, test } from "bun:test";
import { ETHEREUM_SWAP_MIN_USD, ethereumMinimumProblem, requireEthereumMinimum, routeUsesEthereum } from "./minimum";
import { planSwap, type RouteOption } from "./plan";
import { ECOSYSTEM_TOKENS } from "../dex/ecosystem-tokens";

describe("Bobby's $10 Ethereum swap input-value minimum", () => {
  test("$9.99 is refused; exactly $10 and above are eligible", () => {
    expect(ETHEREUM_SWAP_MIN_USD).toBe(10);
    expect(ethereumMinimumProblem(true, 9.99)).not.toBeNull();
    expect(ethereumMinimumProblem(true, 9.999999)).not.toBeNull();
    expect(ethereumMinimumProblem(true, 10)).toBeNull();
    expect(ethereumMinimumProblem(true, 10.01)).toBeNull();
    expect(() => requireEthereumMinimum(true, 9.99)).toThrow("at least $10");
  });
  test("10 wTXC is refused if its total value is below $10, not accepted as ten coins", () => {
    // Explicit price fixture, not a live price claim.
    const tenWtxcValue = 10 * 0.08;
    expect(tenWtxcValue).toBe(0.8);
    expect(ethereumMinimumProblem(true, tenWtxcValue)).not.toBeNull();
    expect(ethereumMinimumProblem(true, 125 * 0.08)).toBeNull();
  });
  test("missing, zero, negative and non-finite dollar values fail closed, including testers", () => {
    for (const value of [null, undefined, 0, -10, NaN, Infinity, -Infinity]) {
      expect(ethereumMinimumProblem(true, value)).not.toBeNull();
    }
  });
  test("Ethereum includes pools, cross-chain sends or payouts, TSD, wrapped, Relay and multi-step routes", () => {
    const routes: RouteOption[] = [
      { kind: "across", originNetwork: "ethereum", destinationNetwork: "base", tokenIn: "a", tokenOut: "b" },
      { kind: "across", originNetwork: "base", destinationNetwork: "ethereum", tokenIn: "a", tokenOut: "b" },
      { kind: "dex", network: "ethereum", tokenIn: "a", tokenOut: "b" },
      { kind: "xchain", from: "BTC", to: "ETH" },
      { kind: "xchain", from: "ETH", to: "BTC" },
      { kind: "xchain", from: "USDC", to: "BTC" },
      { kind: "tsd", direction: "buy", coin: "BTC" },
      { kind: "tsd", direction: "sell", coin: "BTC" },
      { kind: "two", network: "ethereum", direction: "dex_then_x", token: "a", coin: "BTC", mids: ["ETH"] },
      { kind: "two", network: "base", direction: "x_then_dex", token: "a", coin: "ETH", mids: ["ETH.BASE"] },
      { kind: "relay", direction: "from_hype" },
      { kind: "relay", direction: "to_ton" },
      { kind: "hype_chain", direction: "to_ton_usdt", via: "tsd", coin: "TSD" },
      { kind: "wrapped_chain", direction: "buy", coin: "TXC" },
    ];
    for (const route of routes) {
      expect(routeUsesEthereum(route)).toBe(true);
      expect(ethereumMinimumProblem(routeUsesEthereum(route), 9.99)).not.toBeNull();
    }
  });
  test("Base ETH, BNB, PulseChain, TON-only and BTC to LTC do not inherit this minimum", () => {
    const routes: RouteOption[] = [
      { kind: "dex", network: "base", tokenIn: "a", tokenOut: "b" },
      { kind: "dex", network: "bsc", tokenIn: "a", tokenOut: "b" },
      { kind: "dex", network: "pulsechain", tokenIn: "a", tokenOut: "b" },
      { kind: "xchain", from: "BNB", to: "BTC" },
      { kind: "xchain", from: "ETH.BASE", to: "BTC" },
      { kind: "xchain", from: "BTC", to: "LTC" },
      { kind: "two", network: "base", direction: "dex_then_x", token: "a", coin: "BTC", mids: ["ETH.BASE"] },
      { kind: "ston" },
    ];
    for (const route of routes) {
      expect(routeUsesEthereum(route)).toBe(false);
      expect(ethereumMinimumProblem(routeUsesEthereum(route), 0.8)).toBeNull();
    }
  });
  test("actual wrapped-coin plans all identify their Ethereum route", () => {
    for (const symbol of ["wTXC", "wISK", "wZCU"]) {
      const token = ECOSYSTEM_TOKENS.find((t) => t.symbol === symbol);
      if (!token) throw new Error(`Missing ${symbol}`);
      const plan = planSwap({ kind: "token", network: "ethereum", address: token.address, symbol }, { kind: "tsd" });
      expect(plan.options.length).toBeGreaterThan(0);
      expect(plan.options.every(routeUsesEthereum)).toBe(true);
    }
  });
});