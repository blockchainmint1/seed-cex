import { describe, expect, test } from "bun:test";
import { holdingsTotal, priceFor } from "./rules";

describe("balance snapshot pricing", () => {
  test("TSD is always $1", () => expect(priceFor("TSD", { TSD: 5 }, {})).toBe(1));
  test("reference quote beats Seeds' book", () => expect(priceFor("TXC", { TXC: 0.08 }, { TXC: 0.5 })).toBe(0.08));
  test("ISK falls back to Seeds' own book", () => expect(priceFor("ISK", {}, { ISK: 0.02 })).toBe(0.02));
  test("unknown coin has no price", () => expect(priceFor("SCAM", {}, {})).toBeNull());
  test("unpriced coins add nothing to the total", () =>
    expect(holdingsTotal([{ coin: "TXC", network: "txc", amount: 100, usd: 8 }, { coin: "SCAM", network: "base", amount: 1e9, usd: null }])).toBe(8));
});
