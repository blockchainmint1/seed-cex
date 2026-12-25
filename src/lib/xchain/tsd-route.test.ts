import { describe, expect, test } from "bun:test";
import { withPathStates } from "@/lib/paths/state";
import { swapCoin } from "./assets";
import {
  afterBridgeFee, BRIDGE_USDC_CONTRACT, bridgeProgress, firstSendDone, formatEth, gasNeedWei, gasPreflight, gasTopUpWei,
  GAS_LIMITS, GAS_SWAP_LEG, GAS_USDC_TRANSFER, legPriceOk, legProtocols, mintOrderProblem, pickLeg,
  redeemOrderProblem, routeBlocker, routeCoinProblem, routeGasUnits, routePockets, routeSteps, stepIndex, TSD_ROUTE, TSD_ROUTE_PAUSED_MESSAGE, tsdRouteStartPause,
} from "./tsd-route";
import { SWAP_LIMITS } from "./send-rules";

const c = (id: string) => swapCoin(id)!;
const all = { mode: "access", hasKey: true, pockets: ["TXC", "EVM", "BTC", "LTC", "DOGE", "SOL"] };
const EVM_POCKET = "0x1111111111111111111111111111111111111111";
const TXC_POCKET = "TiwXXpo37QWNnykS1LTHVfmJArTvSETNX5";
const goodRedeem = {
  id: "8f0b5b3e-5d0c-4d33-9d1a-9d6f2d6d1a11", depositAddress: "TqC3cMKoJmGPg7m1xZgUCc6v7GypG3qJ5d", payoutAddress: EVM_POCKET,
  chain: "ethereum", amountExpected: 50, feeBps: 0, memo: null,
};

describe("which coins a TSD swap can reach", () => {
  test("native Ethereum sells budget the native deposit as well as the USDC transfer", () => {
    expect(routeGasUnits("sell",c("ETH"))).toBe(200_000n);
    expect(routeGasUnits("sell",c("USDC"))).toBe(80_000n);
  });
  test("BNB and BNB Chain USDT can be bought and sold through TSD Bridge", () => {
    for (const id of ["BNB", "USDT.BSC"]) {
      const coin = swapCoin(id);
      if (!coin) throw new Error(`${id} missing`);
      expect(routeCoinProblem("buy", coin)).toBeNull();
      expect(routeCoinProblem("sell", coin)).toBeNull();
      expect(routeGasUnits("sell", coin)).toBe(80_000n);
      expect(routeGasUnits("buy", coin)).toBe(360_000n);
    }
  });
  test("buy: any THORChain coin the pocket can hold", () => {
    for (const id of ["BTC", "ETH", "LTC", "DOGE", "SOL", "XRP", "USDC"]) expect(routeCoinProblem("buy", c(id))).toBeNull();
  });
  test("buy: a coin the pocket can't hold is refused", () => {
    expect(routeCoinProblem("buy", c("ATOM"))).toMatch(/can't hold/);
  });
  test("buy: a coin Seeds can't swap back to TSD is refused (no one-way trips)", () => {
    expect(routeCoinProblem("buy", c("ZEC"))).toMatch(/back to TSD/);
    expect(routeCoinProblem("buy", c("USDC.BSC"))).toMatch(/back to TSD/);
  });
  test("sell: only coins Seeds can send from the pocket", () => {
    expect(routeCoinProblem("sell", c("BTC"))).toBeNull();
    expect(routeCoinProblem("sell", c("ZEC"))).toMatch(/can't send/);
  });
  test("every route needs the TXC pocket (TSD) and the EVM pocket (USDC in between)", () => {
    expect(routePockets("buy", c("BTC")).sort()).toEqual(["BTC", "EVM", "TXC"]);
    expect(routePockets("sell", c("USDC")).sort()).toEqual(["EVM", "TXC"]);
  });
});

describe("who can start a TSD swap", () => {
  const base = { direction: "buy" as const, coin: c("BTC"), link: all, isAdmin: true, amountUsd: 50, tsdAmount: 50 };
  test("direct routes are open to members who aren't testers", () => {
    expect(routeBlocker({ ...base, isAdmin: false })).toBeNull();
  });
  test("approve-every-trade links can't", () => {
    expect(routeBlocker({ ...base, link: { ...all, mode: "approve" } })).toMatch(/instant access/);
  });
  test("direct non-testers keep the pocket and minimum checks; Seeds sets no size limit (Dec 25 2026)", () => {
    expect(routeBlocker({ ...base, isAdmin: false, link: { ...all, hasKey: false } })).not.toBeNull();
    expect(routeBlocker({ ...base, isAdmin: false, tsdAmount: 9.99 })).not.toBeNull();
    expect(routeBlocker({ ...base, isAdmin: false, amountUsd: SWAP_LIMITS.perSwapUsd + 1 })).toBeNull();
  });
  test("a pocket missing the EVM key can't", () => {
    expect(routeBlocker({ ...base, link: { ...all, pockets: ["TXC", "BTC"] } })).toMatch(/missing EVM/);
  });
  test(`under the bridge minimum of ${TSD_ROUTE.minTsd} TSD is refused`, () => {
    expect(TSD_ROUTE.minTsd).toBe(10);
    expect(routeBlocker({ ...base, tsdAmount: 9.99 })).toMatch(/minimum is 10/);
  });
  test(`beta testers have no per-swap cap (others: $${SWAP_LIMITS.perSwapUsd})`, () => {
    expect(routeBlocker({ ...base, amountUsd: 25_000 })).toBeNull();
  });
  test("as shipped, direct routes are open to everyone and every internal route is refused (QA-0118 containment)", () => {
    expect(TSD_ROUTE_PAUSED_MESSAGE).toMatch(/temporarily paused/);
    for (const tester of [true, false]) {
      expect(tsdRouteStartPause(tester, false)).toBeNull();
      expect(tsdRouteStartPause(tester, true)).toBe(TSD_ROUTE_PAUSED_MESSAGE);
    }
  });
  test("the owner's switches decide who may start: early access first, then everyone", () => {
    withPathStates({ tsd_compound: "testers" }, () => {
      expect(tsdRouteStartPause(true, true)).toBeNull();
      expect(tsdRouteStartPause(false, true)).toBe(TSD_ROUTE_PAUSED_MESSAGE);
    });
    withPathStates({ tsd_compound: "open", tsd_direct: "open" }, () => {
      for (const tester of [true, false]) for (const internal of [true, false]) expect(tsdRouteStartPause(tester, internal)).toBeNull();
    });
    withPathStates({ tsd_direct: "testers" }, () => {
      expect(tsdRouteStartPause(true, false)).toBeNull();
      expect(tsdRouteStartPause(false, false)).toBe(TSD_ROUTE_PAUSED_MESSAGE);
    });
    withPathStates({ tsd_direct: "off" }, () => expect(tsdRouteStartPause(true, false)).toBe(TSD_ROUTE_PAUSED_MESSAGE));
  });
});

describe("TSD Bridge answers are checked before any coin moves", () => {
  const want = { payout: EVM_POCKET, amount: 50, maxFeeBps: 0 };
  test("a correct cash-out order passes (address case doesn't matter)", () => {
    expect(redeemOrderProblem({ ...goodRedeem, payoutAddress: EVM_POCKET.toUpperCase().replace("0X", "0x") }, want)).toBeNull();
  });
  test("paying any other address is refused", () => {
    expect(redeemOrderProblem({ ...goodRedeem, payoutAddress: "0x2222222222222222222222222222222222222222" }, want)).toMatch(/different address/);
  });
  test("a fee above the one shown is refused", () => {
    expect(redeemOrderProblem({ ...goodRedeem, feeBps: 50 }, want)).toMatch(/fee/);
  });
  test("a different amount, network, memo or deposit address is refused", () => {
    expect(redeemOrderProblem({ ...goodRedeem, amountExpected: 49 }, want)).toMatch(/amount/);
    expect(redeemOrderProblem({ ...goodRedeem, chain: "base" }, want)).toMatch(/network/);
    expect(redeemOrderProblem({ ...goodRedeem, memo: "x" }, want)).toMatch(/memo/);
    expect(redeemOrderProblem({ ...goodRedeem, depositAddress: "txc1qnotlegacy" }, want)).toMatch(/deposit address/);
  });
  test("a mint order must issue TSD to the member's own TXC pocket for Ethereum USDC", () => {
    const o = { id: "x", depositAddress: EVM_POCKET, recipient: TXC_POCKET, depositTokenContract: BRIDGE_USDC_CONTRACT.toUpperCase().replace("0X", "0x"), mintFeeBps: 0 };
    expect(mintOrderProblem(o, { recipient: TXC_POCKET, maxFeeBps: 0 })).toBeNull();
    expect(mintOrderProblem({ ...o, recipient: "TqC3cMKoJmGPg7m1xZgUCc6v7GypG3qJ5d" }, { recipient: TXC_POCKET, maxFeeBps: 0 })).toMatch(/different address/);
    expect(mintOrderProblem({ ...o, depositTokenContract: "0xdac17f958d2ee523a2206206994597c13d831ec7" }, { recipient: TXC_POCKET, maxFeeBps: 0 })).toMatch(/USDC/);
  });
  test("'paid' needs the payout transaction, not just a status", () => {
    expect(bridgeProgress({ status: "released" }, "buy")).toBe("waiting");
    expect(bridgeProgress({ status: "released", releaseTxHash: "0xabc" }, "buy")).toBe("paid");
    expect(bridgeProgress({ status: "released", mintTxid: "ab12" }, "sell")).toBe("paid");
    expect(bridgeProgress({ status: "paying", refundTxid: "r1" }, "buy")).toBe("refunded");
    expect(bridgeProgress({ status: "expired" }, "buy")).toBe("failed");
  });
});

describe("amounts and price drift", () => {
  test("0% bridge fee: 50 TSD becomes 50 USDC", () => {
    expect(afterBridgeFee(50, 0)).toBe(50);
  });
  test("a 1% fee is taken off, rounded down", () => {
    expect(afterBridgeFee(100, 100)).toBe(99);
  });
  test(`the THORChain step may run up to ${TSD_ROUTE.legTolerance * 100}% below the price shown, scaled to the actual amount`, () => {
    expect(TSD_ROUTE.legTolerance).toBe(0.02);
    expect(legPriceOk(0.001, 50, 50, 0.00098)).toBe(true);
    expect(legPriceOk(0.001, 50, 50, 0.000979)).toBe(false);
    expect(legPriceOk(0.001, 50, 25, 0.00049)).toBe(true);
  });
});

describe("Seeds gas wallet", () => {
  test(`caps: $${GAS_LIMITS.perRouteUsd} per swap, $${GAS_LIMITS.dailyUsd} a day`, () => {
    expect(GAS_LIMITS).toEqual({ perRouteUsd: 5, dailyUsd: 100 });
  });
  test("sends only the shortfall, nothing when the pocket can already pay", () => {
    expect(gasTopUpWei(1000n, 400n)).toBe(600n);
    expect(gasTopUpWei(1000n, 1000n)).toBe(0n);
  });
  test("a pocket's ETH need is the gas times today's max fee, with 25% headroom", () => {
    const gwei = 20_000_000_000n; // 20 gwei
    expect(gasNeedWei(GAS_SWAP_LEG, gwei)).toBe(9_000_000_000_000_000n); // 0.009 ETH including reset
    expect(gasNeedWei(0n, gwei)).toBe(0n);
  });
  test("TSD -> USDC needs no Ethereum gas; TSD -> BTC pays for the THORChain leg", () => {
    expect(routeGasUnits("buy", swapCoin("USDC")!)).toBe(0n);
    expect(routeGasUnits("buy", swapCoin("BTC")!)).toBe(GAS_SWAP_LEG);
  });
  test("selling USDC pays only the transfer; selling an ERC-20 pays both legs; XRP only the transfer", () => {
    expect(routeGasUnits("sell", swapCoin("USDC")!)).toBe(GAS_USDC_TRANSFER);
    expect(routeGasUnits("sell", swapCoin("USDT")!)).toBe(GAS_USDC_TRANSFER + GAS_SWAP_LEG);
    expect(routeGasUnits("sell", swapCoin("XRP")!)).toBe(GAS_USDC_TRANSFER);
  });
  test("a pocket that can't pay the fee is stopped before anything is sent", () => {
    const need = gasNeedWei(GAS_SWAP_LEG, 20_000_000_000n);
    expect(gasPreflight({ needWei: need, haveWei: need, coveredBySeeds: false })).toBeNull();
    expect(gasPreflight({ needWei: need, haveWei: need + 1n, coveredBySeeds: false })).toBeNull();
    expect(gasPreflight({ needWei: need, haveWei: 0n, coveredBySeeds: false })).toContain("0.009 ETH");
    expect(gasPreflight({ needWei: need, haveWei: 0n, coveredBySeeds: true })).toBeNull();
    expect(gasPreflight({ needWei: 0n, haveWei: 0n, coveredBySeeds: false })).toBeNull();
    expect(gasPreflight({ needWei: need, haveWei: null, coveredBySeeds: false })).toBeNull();
  });
  test("ETH amounts read as plain digits", () => {
    expect(formatEth(7_000_000_000_000_000n)).toBe("0.007");
    expect(formatEth(0n)).toBe("0");
    expect(formatEth(10n ** 18n)).toBe("1.0");
  });
});

describe("progress tracker", () => {
  test("buy BTC: four steps, bridging is step 2", () => {
    expect(routeSteps("buy", "BTC")).toHaveLength(4);
    expect(stepIndex("buy", "bridging", false)).toBe(1);
    expect(stepIndex("buy", "swap_sent", false)).toBe(2);
    expect(stepIndex("buy", "done", false)).toBe(4);
  });
  test("TSD -> USDC has no THORChain step", () => {
    expect(routeSteps("buy", "USDC")).toHaveLength(3);
    expect(stepIndex("buy", "done", true)).toBe(3);
  });
  test("sell BTC: swap first, then TSD Bridge", () => {
    expect(stepIndex("sell", "swapping", false)).toBe(0);
    expect(stepIndex("sell", "swap_sent", false)).toBe(1);
    expect(stepIndex("sell", "bridging", false)).toBe(2);
  });
});

describe("TSD swaps through THORChain or Maya", () => {
  test("TSD to Bitcoin or Ether can go through either network", () => {
    expect(legProtocols("buy", c("BTC"), c("USDC"))).toEqual(["thorchain", "maya"]);
    expect(legProtocols("sell", c("ETH"), c("USDC"))).toEqual(["thorchain", "maya"]);
  });
  test("coins Seeds can't send into Maya stay THORChain-only", () => {
    expect(legProtocols("buy", c("DOGE"), c("USDC"))).toEqual(["thorchain"]);
    expect(legProtocols("sell", c("LTC"), c("USDC"))).toEqual(["thorchain"]);
  });
  test("the network paying more is chosen", () => {
    const best = pickLeg([{ protocol: "thorchain" as const, ok: true, expectedOut: 0.000787 }, { protocol: "maya" as const, ok: true, expectedOut: 0.000788 }]);
    expect(best?.protocol).toBe("maya");
  });
  test("a network with no route is never chosen, however good its number", () => {
    const best = pickLeg([{ protocol: "thorchain" as const, ok: true, expectedOut: 1 }, { protocol: "maya" as const, ok: false, expectedOut: 2 }]);
    expect(best?.protocol).toBe("thorchain");
    expect(pickLeg([{ protocol: "maya" as const, ok: false, expectedOut: 2 }])).toBeNull();
  });
  test("the progress steps name the network doing the swap", () => {
    expect(routeSteps("buy", "BTC", "Maya")).toEqual(["TSD sent", "TSD Bridge pays USDC", "Maya swaps", "BTC in your pocket"]);
    expect(routeSteps("buy", "BTC")[2]).toBe("THORChain swaps");
  });
});

describe("the Swap button answers once the member's coins are sent", () => {
  test("buying with TSD: waits while the TSD hasn't left, answers once TSD Bridge has it", () => {
    expect(firstSendDone("buy", "reserved")).toBe(false);
    expect(firstSendDone("buy", "sending_tsd")).toBe(false);
    expect(firstSendDone("buy", "bridging")).toBe(true);
  });
  test("selling for TSD: waits until the coin is sent to the swap network", () => {
    expect(firstSendDone("sell", "reserved")).toBe(false);
    expect(firstSendDone("sell", "swapping")).toBe(false);
    expect(firstSendDone("sell", "swap_sent")).toBe(true);
    expect(firstSendDone("sell", "minting")).toBe(false); // selling USDC: its send to TSD Bridge happens here
    expect(firstSendDone("sell", "bridging")).toBe(true);
  });
  test("a stopped or paused swap answers right away instead of spinning", () => {
    for (const d of ["buy", "sell"] as const) {
      expect(firstSendDone(d, "failed")).toBe(true);
      expect(firstSendDone(d, "needs_ok")).toBe(true);
      expect(firstSendDone(d, "gas_pending")).toBe(true);
    }
  });
});

test("DASH (Maya only) can be bought and sold with TSD through Maya", () => {
  const { SWAP_COINS } = require("./assets");
  const { routeCoinProblem, legProtocols } = require("./tsd-route");
  const dash = SWAP_COINS.find((x: { id: string }) => x.id === "DASH");
  const usdc = SWAP_COINS.find((x: { id: string }) => x.id === "USDC");
  expect(routeCoinProblem("buy", dash)).toBeNull();
  expect(routeCoinProblem("sell", dash)).toBeNull();
  expect(legProtocols("buy", dash, usdc)).toEqual(["maya"]);
  expect(legProtocols("sell", dash, usdc)).toEqual(["maya"]);
});
