import { describe, expect, test } from "bun:test";
import { holdingsTotal, priceFor, shouldPublishAfterScan } from "./rules";

describe("balance snapshot pricing", () => {
  test("TSD is always $1", () => expect(priceFor("TSD", { TSD: 5 }, {})).toBe(1));
  test("reference quote beats Seeds' book", () => expect(priceFor("TXC", { TXC: 0.08 }, { TXC: 0.5 })).toBe(0.08));
  test("ISK falls back to Seeds' own book", () => expect(priceFor("ISK", {}, { ISK: 0.02 })).toBe(0.02));
  test("unknown coin has no price", () => expect(priceFor("SCAM", {}, {})).toBeNull());
  test("unpriced coins add nothing to the total", () =>
    expect(holdingsTotal([{ coin: "TXC", network: "txc", amount: 100, usd: 8 }, { coin: "SCAM", network: "base", amount: 1e9, usd: null }])).toBe(8));
});

describe("forced scan publishing", () => {
  test("a scan that read every wallet publishes the figure", () =>
    expect(shouldPublishAfterScan({ taken: 25, remaining: 0 })).toBe(true));
  test("a scan with wallets left waiting never publishes", () =>
    expect(shouldPublishAfterScan({ taken: 25, remaining: 47 })).toBe(false));
  test("a run that never got the lease measured nothing and must not republish", () =>
    expect(shouldPublishAfterScan({ taken: 0, remaining: 0, skipped: "another run is going" })).toBe(false));
});
