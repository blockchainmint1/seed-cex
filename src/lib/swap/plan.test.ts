import { describe, expect, test } from "bun:test";
import { withPathStates } from "@/lib/paths/state";
import { agreedMinimum, availableSwapOptions, bestIndex, coinForToken, dexTwin, floorAmount, normalizeSide, planSwap, twoStepMids, type RouteOption, type SwapSide } from "./plan";
import { swapCoin } from "@/lib/xchain/assets";
import { NATIVE } from "@/lib/dex/venues";
import { TSD_DEX } from "@/lib/dex/swap-rules";

const PEPE = "0x6982508145454Ce325dDbE47a25d4ec3d2311933";
const AERO = "0x940181a94A35A4569E4529A3CDfB74e38FD98631";
const coin = (id: string): SwapSide => ({ kind: "coin", id });
const token = (network: "ethereum" | "base" | "bsc" | "pulsechain", address: string, symbol = "X"): SwapSide => ({ kind: "token", network, address, symbol });

describe("pool twins", () => {
  test("Ether is Ethereum's native coin; Base USDC is its contract", () => {
    expect(dexTwin(swapCoin("ETH")!)).toEqual({ network: "ethereum", address: NATIVE });
    expect(dexTwin(swapCoin("USDC.BASE")!)).toEqual({ network: "base", address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" });
    expect(dexTwin(swapCoin("BTC")!)).toBeNull();
  });
  test("a listed token is the same coin", () => {
    expect(coinForToken("ethereum", "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48")?.id).toBe("USDC");
    expect(normalizeSide(token("ethereum", TSD_DEX))).toEqual({ kind: "tsd" });
    expect(normalizeSide(token("ethereum", PEPE)).kind).toBe("token");
  });
});

describe("planSwap", () => {
  test("BNB and BNB Chain USDT each reach TSD in both directions", () => {
    for (const id of ["BNB", "USDT.BSC"]) {
      expect(planSwap({ kind: "tsd" }, coin(id)).options).toContainEqual({ kind: "tsd", direction: "buy", coin: id });
      expect(planSwap(coin(id), { kind: "tsd" }).options).toContainEqual({ kind: "tsd", direction: "sell", coin: id });
      expect(planSwap(coin(id), coin("BTC")).options).toContainEqual({ kind: "xchain", from: id, to: "BTC" });
    }
  });
  test("BNB to USDT on BNB Chain retains the PancakeSwap alternative", () => {
    expect(planSwap(coin("BNB"), coin("USDT.BSC")).options).toContainEqual({ kind: "dex", network: "bsc", tokenIn: NATIVE, tokenOut: "0x55d398326f99059ff775485246999027b3197955" });
  });
  test("BTC → ETH goes through THORChain/Maya", () => {
    expect(planSwap(coin("BTC"), coin("ETH")).options).toEqual([{ kind: "xchain", from: "BTC", to: "ETH" }]);
  });
  test("ETH → USDC on Ethereum is offered both ways, so the better price can win", () => {
    const kinds = planSwap(coin("ETH"), coin("USDC")).options.map((o) => o.kind);
    expect(kinds).toEqual(["xchain", "dex"]);
  });
  test("ETH → PEPE is a pool swap", () => {
    expect(planSwap(coin("ETH"), token("ethereum", PEPE)).options).toEqual([{ kind: "dex", network: "ethereum", tokenIn: NATIVE, tokenOut: PEPE }]);
  });
  test("PEPE on Ethereum → Bitcoin is two steps through a plain Ethereum coin", () => {
    const p = planSwap(token("ethereum", PEPE, "PEPE"), coin("BTC"));
    expect(p.options).toHaveLength(1);
    const o = p.options[0]!;
    expect(o.kind).toBe("two");
    if (o.kind === "two") {
      expect(o.direction).toBe("dex_then_x");
      expect(o.mids).toContain("ETH");
      expect(o.mids).toContain("USDC");
      expect(o.mids.every((m) => ["ETH", "USDC", "USDT"].includes(m))).toBe(true);
    }
  });
  test("Bitcoin → a Base token is two steps landing in the pocket on Base", () => {
    const o = planSwap(coin("BTC"), token("base", AERO, "AERO")).options[0]!;
    expect(o.kind).toBe("two");
    if (o.kind === "two") {
      expect(o.direction).toBe("x_then_dex");
      expect(o.network).toBe("base");
      expect(o.mids).toEqual(expect.arrayContaining(["ETH.BASE"]));
    }
  });
  test("a token on Base can't start a two-step swap (Seeds sends into THORChain from Ethereum only)", () => {
    const p = planSwap(token("base", AERO), coin("BTC"));
    expect(p.options).toEqual([]);
    expect(p.problem).toMatch(/Ethereum only/);
  });
  test("PulseChain coins stay on PulseChain", () => {
    expect(planSwap(coin("BTC"), token("pulsechain", "0x95B303987A60C71504D99Aa1b13B4DA07b0790ab")).problem).toMatch(/PulseChain/);
  });
  test("Ethereum and Base tokens get an Across preview, not a same-network pool route", () => {
    expect(planSwap(token("ethereum", PEPE), token("base", AERO)).options).toEqual([{ kind: "across", originNetwork: "ethereum", destinationNetwork: "base", tokenIn: PEPE, tokenOut: AERO }]);
  });
  test("150 USDC on Ethereum to ETH on Base retains THORChain/Maya and adds Across", () => {
    const options = planSwap(coin("USDC"), coin("ETH.BASE")).options;
    expect(options).toContainEqual({ kind: "xchain", from: "USDC", to: "ETH.BASE" });
    expect(options).toContainEqual({ kind: "across", originNetwork: "ethereum", destinationNetwork: "base", tokenIn: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", tokenOut: NATIVE });
    expect(options.some((o) => o.kind === "dex")).toBe(false);
  });
  test("Base ETH to Ethereum USDC has the reverse Across preview", () => {
    expect(planSwap(coin("ETH.BASE"), coin("USDC")).options).toContainEqual({ kind: "across", originNetwork: "base", destinationNetwork: "ethereum", tokenIn: NATIVE, tokenOut: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" });
  });
  test("native USDC Ethereum ↔ Base puts Circle Standard first and LI.FI second in both directions", () => {
    for (const [from, to, originNetwork, destinationNetwork, tokenIn, tokenOut] of [
      ["USDC", "USDC.BASE", "ethereum", "base", "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"],
      ["USDC.BASE", "USDC", "base", "ethereum", "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"],
    ] as const) {
      const options = planSwap(coin(from), coin(to)).options.filter((o) => o.kind === "circle" || o.kind === "lifi" || o.kind === "across");
      expect(options[0]).toEqual({ kind: "circle", originNetwork, destinationNetwork, tokenIn, tokenOut });
      expect(options[1]).toEqual({ kind: "lifi", originNetwork, destinationNetwork, tokenIn, tokenOut });
      expect(options).toContainEqual({ kind: "across", originNetwork, destinationNetwork, tokenIn, tokenOut });
    }
  });
  test("TSD → BTC is a TSD Bridge route; TSD → PEPE is the Ethereum pool route", () => {
    expect(planSwap({ kind: "tsd" }, coin("BTC")).options).toEqual([{ kind: "tsd", direction: "buy", coin: "BTC" }]);
    expect(planSwap({ kind: "tsd" }, token("ethereum", PEPE)).options).toEqual([{ kind: "dex", network: "ethereum", tokenIn: TSD_DEX, tokenOut: PEPE }]);
  });
  test("TSD → ETH compares the bridge route with the pool route", () => {
    expect(planSwap({ kind: "tsd" }, coin("ETH")).options.map((o) => o.kind)).toEqual(["tsd", "dex"]);
  });
  test("TSD → USDC stays the plain bridge conversion", () => {
    expect(planSwap({ kind: "tsd" }, coin("USDC")).options).toEqual([{ kind: "tsd", direction: "buy", coin: "USDC" }]);
  });
  test("the same coin twice is refused, even under two names", () => {
    expect(planSwap(coin("ETH"), token("ethereum", NATIVE)).problem).toBe("Pick two different coins.");
  });
});

test("the TSD switches decide which choices are offered: direct routes follow tsd_direct, every other TSD choice follows tsd_compound", () => {
  const options: RouteOption[] = [
    { kind: "tsd", direction: "buy", coin: "BTC" },
    { kind: "dex", network: "ethereum", tokenIn: TSD_DEX, tokenOut: PEPE },
    { kind: "hype_chain", direction: "to_hype", via: "tsd", coin: "TSD" },
    { kind: "wrapped_chain", direction: "sell", coin: "TXC" },
    { kind: "wrapped_chain", direction: "buy", coin: "TXC" },
    { kind: "wrapped_chain", direction: "buy", coin: "TXC", tokenIn: "TSD" },
    { kind: "xchain", from: "BTC", to: "ETH" },
    { kind: "dex", network: "ethereum", tokenIn: NATIVE, tokenOut: PEPE },
    { kind: "wrapped_chain", direction: "buy", coin: "TXC", tokenIn: NATIVE },
  ];
  // As shipped: tsd_compound is off for everyone, tsd_direct is open.
  expect(availableSwapOptions(options)).toEqual([options[0], ...options.slice(6)]);
  expect(availableSwapOptions(options, { tsdTester: true })).toEqual([options[0], ...options.slice(6)]);
  withPathStates({ tsd_compound: "testers" }, () => {
    expect(availableSwapOptions(options, { tsdTester: true })).toEqual(options);
    expect(availableSwapOptions(options)).toEqual([options[0], ...options.slice(6)]);
  });
  withPathStates({ tsd_compound: "open" }, () => expect(availableSwapOptions(options)).toEqual(options));
  withPathStates({ tsd_direct: "testers" }, () => expect(availableSwapOptions(options)).toEqual(options.slice(6)));
});

describe("two-step helpers", () => {
  test("the middle coin is never the coin being bought", () => {
    expect(twoStepMids("dex_then_x", "ethereum", swapCoin("ETH")!)).not.toContain("ETH");
  });
  test("agreed minimum = shown less price protection", () => {
    expect(agreedMinimum(100, 100)).toBe(99);
    expect(agreedMinimum(0, 100)).toBe(0);
  });
  test("best output wins; empty quotes are skipped", () => {
    expect(bestIndex([null, 5, 7, 7])).toBe(2);
    expect(bestIndex([null, 0])).toBeNull();
  });
  test("amounts handed on are rounded down, never up", () => {
    expect(floorAmount(1.23456789, 6)).toBe("1.234567");
    expect(floorAmount(0.1 + 0.2, 8)).toBe("0.3");
    expect(floorAmount(-1, 8)).toBe("0");
  });
});

describe("HYPE through Relay", () => {
  test("ETH → HYPE and HYPE → ETH go through Relay", () => {
    expect(planSwap(coin("ETH"), { kind: "hype" }).options).toEqual([{ kind: "relay", direction: "to_hype" }]);
    expect(planSwap({ kind: "hype" }, coin("ETH")).options).toEqual([{ kind: "relay", direction: "from_hype" }]);
  });
  test("any other coin or TSD reaches HYPE in one tap through ETH", () => {
    expect(planSwap({ kind: "hype" }, coin("BTC")).options).toEqual([{ kind: "hype_chain", direction: "from_hype", via: "xchain", coin: "BTC" }]);
    expect(planSwap(coin("BTC"), { kind: "hype" }).options).toEqual([{ kind: "hype_chain", direction: "to_hype", via: "xchain", coin: "BTC" }]);
    expect(planSwap({ kind: "tsd" }, { kind: "hype" }).options).toEqual([{ kind: "hype_chain", direction: "to_hype", via: "tsd", coin: "TSD" }]);
    expect(planSwap({ kind: "hype" }, { kind: "tsd" }).options).toEqual([{ kind: "hype_chain", direction: "from_hype", via: "tsd", coin: "TSD" }]);
  });
});

import { planSwap as planSwapTxc } from "./plan";
test("native TXC sell-back has its own wrapped sell price path", () => {
  expect(planSwapTxc({ kind: "tsd" }, { kind: "txc" }).options).toEqual([{ kind: "wrapped_chain", direction: "buy", coin: "TXC" }]);
  for (const coin of ["TXC", "ISK", "ZCU"] as const) expect(planSwapTxc({ kind: "txc", coin }, { kind: "tsd" }).options).toEqual([{ kind: "wrapped_chain", direction: "sell", coin }]);
});
test("TSD -> ISK and TSD -> ZCU are open", () => {
  for (const coin of ["ISK", "ZCU"] as const) {
    expect(planSwapTxc({ kind: "tsd" }, { kind: "txc", coin }).options.length).toBeGreaterThan(0);
  }
  expect(planSwapTxc({ kind: "txc", coin: "ISK" }, { kind: "txc", coin: "ZCU" }).problem).not.toBe("Pick two different coins.");
});
test("any Ethereum coin, and the wrapped coin itself, goes to TXC in one tap", () => {
  expect(planSwapTxc({ kind: "coin", id: "ETH" as never }, { kind: "txc" }).options).toEqual([{ kind: "wrapped_chain", direction: "buy", coin: "TXC", tokenIn: "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" }]);
  const wtxc = { kind: "token", network: "ethereum", address: "0x9FC65df3997073B8551Ffd617154B5102fACbb88", symbol: "wTXC" } as const;
  expect(planSwapTxc(wtxc, { kind: "txc" }).options).toEqual([{ kind: "wrapped_chain", direction: "buy", coin: "TXC", tokenIn: "0x9fc65df3997073b8551ffd617154b5102facbb88" }]);
});
test("BTC, DASH and LTC reach TXC in one tap through ETH first (Bobby, Dec 3 2026)", () => {
  const eth = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
  for (const id of ["BTC", "DASH", "LTC"]) {
    expect(planSwapTxc({ kind: "coin", id: id as never }, { kind: "txc" }).options).toEqual([{ kind: "wrapped_chain", direction: "buy", coin: "TXC", tokenIn: eth, preCoin: id }]);
  }
  expect(planSwapTxc({ kind: "coin", id: "BTC" as never }, { kind: "txc", coin: "ZCU" }).options[0]).toMatchObject({ coin: "ZCU", preCoin: "BTC" });
});
test("coins with no one-tap path to TXC say what to do instead", () => {
  expect(planSwapTxc({ kind: "hype" }, { kind: "txc" }).problem).toMatch(/HYPE to ETH first/);
  const baseToken = { kind: "token", network: "base", address: "0x1111111111111111111111111111111111111111", symbol: "XYZ" } as const;
  expect(planSwapTxc(baseToken, { kind: "txc" }).problem).toMatch(/Coins on Base can't reach TXC/);
  expect(planSwapTxc({ kind: "coin", id: "ETH.BASE" as never }, { kind: "txc" }).problem).toMatch(/can't send ETH on Base/);
});
