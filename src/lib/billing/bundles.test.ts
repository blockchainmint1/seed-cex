import { describe, expect, test } from "bun:test";
import { BUNDLES, bundleBuyable, bundleById, bundleCoinValue } from "./bundles";

describe("starter bundles", () => {
  test("Starter is $5 TXC + $4 ETH on Ethereum + $1 ETH on Base for $10", () => {
    const b = bundleById("starter")!;
    expect(b.priceUsd).toBe(10);
    expect(b.items.map((i) => [i.coin, i.network, i.usd])).toEqual([["TXC", "texitcoin", 5], ["ETH", "ethereum", 4], ["ETH", "base", 1]]);
    expect(bundleCoinValue(b)).toBe(10);
  });
  test("Trader costs $399 for $399 of coins, with $64 TSD, the class and a month of Plus", () => {
    const b = bundleById("trader")!;
    expect(b.priceUsd).toBe(399);
    expect(b.items.map((i) => [i.label, i.usd])).toEqual([["TXC", 100], ["ISK", 100], ["ZCU", 100], ["TSD", 64], ["ETH on Ethereum", 25], ["ETH on Base", 10]]);
    expect(bundleCoinValue(b)).toBe(399);
    expect(b.extras).toEqual(["The next To the Moon class, free", "Bundle coins cover the class trade deposit — nothing extra to pay", "One month of Seeds Plus"]);
  });
  test("no bundle can be bought while sales are off or its price is not set", () => {
    for (const b of BUNDLES) expect(bundleBuyable(b)).toBe(false);
  });
});
