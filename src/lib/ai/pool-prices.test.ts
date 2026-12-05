import { describe, expect, test } from "bun:test";
import { poolAddressOf, poolDayRows } from "./pool-prices";
import { pickerCoins } from "./catalog";

describe("pool prices", () => {
  test("only valid pool ids", () => {
    expect(poolAddressOf("POOL:eth:0xF364A7EA901569B4eA3d0e5bFE2cCDDFB1063142")).toBe("0xF364A7EA901569B4eA3d0e5bFE2cCDDFB1063142");
    expect(poolAddressOf("BTC")).toBeNull();
    expect(poolAddressOf("POOL:eth:0x12")).toBeNull();
  });
  test("quiet days carry the last close through yesterday", () => {
    const now = Date.parse("2026-12-05T02:00:00Z");
    const rows = poolDayRows("zcu", [[Date.parse("2026-12-01T00:00:00Z") / 1000, 1, 1, 1, 2, 5], [Date.parse("2026-12-03T00:00:00Z") / 1000, 1, 1, 1, 3, 5]], now);
    expect(rows.map((r) => [r.day, r.close, r.volume])).toEqual([["2026-12-01", 2, 5], ["2026-12-02", 2, 0], ["2026-12-03", 3, 5], ["2026-12-04", 3, 0]]);
  });
  test("drops today's open candle and bad rows", () => {
    const now = Date.parse("2026-12-05T02:00:00Z");
    const rows = poolDayRows("isk", [[Date.parse("2026-12-05T00:00:00Z") / 1000, 1, 1, 1, 1, 1], [Date.parse("2026-12-04T00:00:00Z") / 1000, 1, 2, 0.5, 1.5, 9], [0, 1, 1, 1, 0, 1]], now);
    expect(rows.map((r) => [r.day, r.close])).toEqual([["2026-12-04", 1.5]]);
  });
});
describe("picker", () => {
  const coins = [{ id: "bitcoin" }, { id: "hex" }, { id: "texitcoin" }];
  test("retired coins hidden for new picks", () => expect(pickerCoins(coins, []).map((c) => c.id)).toEqual(["bitcoin", "texitcoin"]));
  test("kept when the plan already holds it", () => expect(pickerCoins(coins, ["hex"]).map((c) => c.id)).toEqual(["bitcoin", "hex", "texitcoin"]));
});

import { addedCoinId, bestPool, poolRef } from "./pool-prices";
describe("coins added from Swap", () => {
  const A = "0x" + "a".repeat(40), B = "0x" + "b".repeat(40);
  test("old ISK/ZCU ids price the pool's base coin; new ids name the coin", () => {
    expect(poolRef(`POOL:eth:${A}`)).toEqual({ net: "eth", pool: A, token: "base" });
    expect(poolRef(`POOL:base:${A}:${B}`)).toEqual({ net: "base", pool: A, token: B });
    expect(poolRef(`POOL:solana:${A}`)).toBeNull();
    expect(poolRef(`POOL:eth:${A}:nope`)).toBeNull();
  });
  test("picks the deepest pool and refuses one under $25,000", () => {
    const list = [{ attributes: { address: A, reserve_in_usd: "30000" } }, { attributes: { address: B, reserve_in_usd: "90000" } }];
    expect(bestPool(list)).toEqual({ pool: B, liquidityUsd: 90000 });
    expect(bestPool([{ attributes: { address: A, reserve_in_usd: "24999" } }])).toBeNull();
  });
  test("one id per network + contract", () => { expect(addedCoinId("eth", A.toUpperCase().replace("0X", "0x"))).toBe(`swap-eth-${A}`); });
});

describe("AC1 paper-only refusal", () => {
  const { paperOnlyCoin } = require("./catalog");
  test("TXC/ISK/ZCU and Swap-added coins stay paper-only", () => {
    for (const id of ["texitcoin", "seeds-pool-isk", "seeds-pool-zcu", "swap-eth-0xabc"]) expect(paperOnlyCoin(id)).toBe(true);
  });
  test("ordinary coins are not", () => expect(paperOnlyCoin("bitcoin")).toBe(false));
});

import { addCapReached, memberCoinLabel } from "./pool-prices";
describe("PS1 member-added coins", () => {
  test("5 adds a day, the 6th is refused", () => {
    expect(addCapReached(4)).toBe(false);
    expect(addCapReached(5)).toBe(true);
  });
  test("member coins show a short contract; starter coins don't", () => {
    expect(memberCoinLabel("swap-eth-0x1234567890abcdef1234567890abcdef12345678")).toEqual({ member: true, contract: "0x1234…5678" });
    expect(memberCoinLabel("bitcoin")).toEqual({ member: false, contract: null });
    expect(memberCoinLabel("seeds-pool-isk").member).toBe(false);
  });
});
