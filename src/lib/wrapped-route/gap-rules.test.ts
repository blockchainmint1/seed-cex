import { describe, expect, test } from "bun:test";
import { compareGap } from "./gap-rules";

describe("compareGap", () => {
  test("Uniswap cheaper by more than 1% → route buys via the pool", () => {
    const v = compareGap({ seedsAsk: 0.1, seedsBid: 0.09, poolBuy: 0.095, poolSell: 0.094 });
    expect(v.bestBuy).toBe("pool");
    expect(v.buyEdgePct).toBeCloseTo(5, 6);
  });
  test("Uniswap more expensive → Seeds stays best for buyers", () => {
    const v = compareGap({ seedsAsk: 0.079, seedsBid: 0.078, poolBuy: 0.087, poolSell: 0.086 });
    expect(v.bestBuy).toBe("seeds");
    expect(v.bestSell).toBe("pool");
  });
  test("a gap under 1% is not worth routing", () => {
    expect(compareGap({ seedsAsk: 0.1, seedsBid: null, poolBuy: 0.0995, poolSell: null }).bestBuy).toBe("seeds");
  });
  test("a 5% public wrap fee wipes out a 3% selling edge", () => {
    const v = compareGap({ seedsAsk: null, seedsBid: 0.1, poolBuy: null, poolSell: 0.103, wrapFeeBps: 500 });
    expect(v.bestSell).toBe("seeds");
  });
  test("empty Seeds book → the pool is the only price", () => {
    expect(compareGap({ seedsAsk: null, seedsBid: null, poolBuy: 0.09, poolSell: 0.089 }).bestBuy).toBe("pool");
  });
  test("no pool price → unknown never claims the pool", () => {
    expect(compareGap({ seedsAsk: null, seedsBid: null, poolBuy: null, poolSell: null }).bestBuy).toBe("unknown");
  });
});
