import { describe, expect, test } from "bun:test";
import { defaultPlan } from "./plan";
import { buyNowTsd, canBuyNow, coinsWaiting, planWaitingInTsd, realTargets } from "./start-now";
import type { PlanSettings } from "./plan";

const btcPlan = { ...defaultPlan, mode: "basket" as const, coins: ["bitcoin"], weights: {}, exitMA: 50, reserve: 0 };

describe("when Seeds offers Buy now anyway", () => {
  test("a 100% BTC plan in TSD (BTC below its 50-day average) is waiting and can buy ~500 TSD now", () => {
    expect(coinsWaiting(btcPlan, {})).toEqual(["bitcoin"]);
    expect(planWaitingInTsd(btcPlan, {})).toBe(true);
    expect(canBuyNow(btcPlan, {})).toBe(true);
    expect(buyNowTsd(btcPlan, 500, {})).toBe(500);
  });
  test("a plan already holding its coins isn't waiting", () => {
    expect(planWaitingInTsd(btcPlan, { bitcoin: 1 })).toBe(false);
    expect(canBuyNow(btcPlan, { bitcoin: 1 })).toBe(false);
  });
  test("the always-in-TSD reserve is not counted as waiting, and isn't spent by buying now", () => {
    const withReserve = { ...btcPlan, reserve: 10 };
    expect(planWaitingInTsd(withReserve, { bitcoin: 0.9 })).toBe(false);
    expect(buyNowTsd(withReserve, 500, {})).toBe(450);
  });
  test("only the waiting part of a basket is bought now", () => {
    const basket = { ...btcPlan, coins: ["bitcoin", "ethereum"], weights: { bitcoin: 60, ethereum: 40 } };
    expect(coinsWaiting(basket, { bitcoin: 0.6 })).toEqual(["ethereum"]);
    expect(buyNowTsd(basket, 1000, { bitcoin: 0.6 })).toBe(400);
  });
  test("momentum plans can show the warning but don't offer Buy now anyway", () => {
    const mom = { ...btcPlan, mode: "momentum" as const };
    expect(planWaitingInTsd(mom, {})).toBe(true);
    expect(canBuyNow(mom, {})).toBe(false);
  });
});

describe("realTargets (QA-0022)", () => {
  const s = { mode: "basket", coins: ["btc", "eth", "xrp", "sol", "trx"], weights: { btc: 20, eth: 20, xrp: 20, sol: 20, trx: 20 } } as unknown as PlanSettings;
  const drifted = { btc: 0.199, eth: 0.197, trx: 0.198, xrp: 0.203, sol: 0.204, tsd: 0 };
  test("nothing bought yet: buys at the set 20% shares, not drifted paper shares", () => {
    const t = realTargets(s, drifted, true);
    for (const c of s.coins) expect(t[c]).toBeCloseTo(0.2, 6);
  });
  test("after real buys: follows the plan's current shares", () => {
    expect(realTargets(s, drifted, false)).toEqual(drifted);
  });
  test("a coin the plan is waiting on stays in TSD", () => {
    const t = realTargets(s, { btc: 0.5, tsd: 0.5 }, true);
    expect(t["eth"]).toBeUndefined();
    expect(t["btc"]).toBeCloseTo(0.2, 6);
    expect(t["tsd"]).toBeCloseTo(0.8, 6);
  });
});
