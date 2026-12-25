import { expect, test } from "bun:test";
import { pauseDetour } from "./pause-detour";
import { tsdCompoundPause } from "@/lib/xchain/tsd-route";
import type { SwapSide } from "./plan";

const NEAR: SwapSide = { kind: "token", network: "ethereum", address: "0x85F17Cf997934a597031b2E18a9aB6ebD4B9f6a4", symbol: "NEAR" };
const XAUT: SwapSide = { kind: "token", network: "ethereum", address: "0x68749665FF8D2d112Fa859AA293F07A622782F38", symbol: "XAUt" };
const TSD: SwapSide = { kind: "tsd" };
// Off as shipped: the detour is offered until the owner opens the tsd_compound path.
const paused = tsdCompoundPause(false) !== null;

test("QA-0148: a bought Ethereum coin is offered USDC first, then TSD, while its one-tap route is paused", () => {
  for (const coin of [NEAR, XAUT]) {
    const d = pauseDetour(coin, TSD);
    if (!paused) { expect(d).toBeNull(); continue; }
    expect(d?.first).toEqual({ from: coin, to: { kind: "coin", id: "USDC" } });
    expect(d?.then).toEqual({ from: { kind: "coin", id: "USDC" }, to: TSD });
  }
});

test("buying such a coin with TSD gets the same two steps the other way round", () => {
  const d = pauseDetour(TSD, NEAR);
  if (!paused) return expect(d).toBeNull();
  expect(d?.first).toEqual({ from: TSD, to: { kind: "coin", id: "USDC" } });
  expect(d?.then.to).toEqual(NEAR);
});

test("open pairs, USDC itself and pairs without TSD get no detour", () => {
  expect(pauseDetour({ kind: "coin", id: "USDC" }, TSD)).toBeNull();
  expect(pauseDetour({ kind: "coin", id: "BTC" }, TSD)).toBeNull();
  expect(pauseDetour(NEAR, XAUT)).toBeNull();
  expect(pauseDetour({ kind: "token", network: "base", address: "0x0000000000000000000000000000000000000001", symbol: "X" }, TSD)).toBeNull();
});
