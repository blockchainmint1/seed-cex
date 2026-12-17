import { describe, expect, test } from "bun:test";
import { BUNDLES, bundleBuyable, bundleById, bundleCoinValue, bundleListingCoverage, bundleSellerReviewProblem, canRequestBundleSeller } from "./bundles";

describe("starter bundles", () => {
  test("Starter is $99 with $89 TSD plus the unchanged $10 of fee coins", () => {
    const b = bundleById("starter")!;
    expect(b.priceUsd).toBe(99);
    expect(b.items.map((i) => [i.coin, i.network, i.usd])).toEqual([["TXC", "texitcoin", 5], ["ETH", "ethereum", 4], ["ETH", "base", 1], ["TSD", "texitcoin", 89]]);
    expect(bundleCoinValue(b)).toBe(99);
  });
  test("Trader costs $399 for $399 of coins, with $64 TSD, the class and a month of Starter", () => {
    const b = bundleById("trader")!;
    expect(b.priceUsd).toBe(399);
    expect(b.items.map((i) => [i.label, i.usd])).toEqual([["TXC", 100], ["ISK", 100], ["ZCU", 100], ["TSD", 64], ["ETH on Ethereum", 25], ["ETH on Base", 10]]);
    expect(bundleCoinValue(b)).toBe(399);
    expect(b.extras).toEqual(["The next To the Moon class, free", "Bundle coins cover the class trade deposit — nothing extra to pay", "One month of Seeds Starter"]);
  });
  test("no bundle can be bought while sales are off or its price is not set", () => {
    for (const b of BUNDLES) expect(bundleBuyable(b)).toBe(false);
  });

  test("new, paused and declined sellers can apply; waiting and approved sellers cannot duplicate", () => {
    expect(canRequestBundleSeller(null)).toBe(true);
    expect(canRequestBundleSeller("paused")).toBe(true);
    expect(canRequestBundleSeller("declined")).toBe(true);
    expect(canRequestBundleSeller("requested")).toBe(false);
    expect(canRequestBundleSeller("approved")).toBe(false);
  });

  test("pause and decline need a seller-facing reason", () => {
    expect(bundleSellerReviewProblem("pause", "")).toContain("reason");
    expect(bundleSellerReviewProblem("decline", "x")).toContain("reason");
    expect(bundleSellerReviewProblem("decline", "Need more history")).toBeNull();
    expect(bundleSellerReviewProblem("approve", "")).toBeNull();
  });

  test("coverage checks every named coin and network, not just the coin symbol", () => {
    const starter = bundleById("starter")!;
    const c = bundleListingCoverage(starter, ["TXC", "ETH"]);
    expect(c).toEqual({ listed: 1, total: 4, missing: ["ETH on Ethereum", "ETH on Base", "TSD"] });
    expect(bundleListingCoverage(starter, ["TXC", "TSD"])).toEqual({ listed: 2, total: 4, missing: ["ETH on Ethereum", "ETH on Base"] });
    expect(bundleListingCoverage(bundleById("trader")!, ["TXC", "ISK", "ZCU", "TSD"])).toEqual({ listed: 4, total: 6, missing: ["ETH on Ethereum", "ETH on Base"] });
  });
});
