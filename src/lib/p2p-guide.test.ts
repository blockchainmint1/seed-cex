import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { P2P_FACTS, P2P_HEADLINE_FACTS, P2P_STEPS, P2P_SELLER_CONTROLS, P2P_STRAIGHT_TALK } from "./p2p-guide";
import { P2P_ASSET_IDS, P2P_ASSETS, PAYMENT_METHODS } from "./p2p-config";
import { NEW_BUYER_TRADES, P2P_FILTERS, publicP2pInfo } from "./p2p-public";

const fns = readFileSync(new URL("./p2p.functions.ts", import.meta.url), "utf8");

describe("P2P guide facts match the rules Seeds enforces", () => {
  test("coins and payment methods come from the marketplace config", () => {
    expect(P2P_FACTS.coins).toBe(P2P_ASSET_IDS.length);
    expect(P2P_FACTS.methods).toBe(PAYMENT_METHODS.length);
    expect(P2P_HEADLINE_FACTS[0]?.value).toBe(String(P2P_ASSET_IDS.length));
    expect(P2P_HEADLINE_FACTS[1]?.value).toBe(String(PAYMENT_METHODS.length));
  });

  test("the pay window and seller fee range are the ones a listing is saved with", () => {
    expect(fns).toContain(`windowMinutes: z.number().int().min(${P2P_FACTS.payWindowMin}).max(${P2P_FACTS.payWindowMax})`);
    expect(fns).toContain(`feePct: z.number().min(0).max(${P2P_FACTS.sellerFeeMaxPct})`);
    expect(P2P_STEPS[2]?.body).toContain("10 to 240 minutes");
    expect(P2P_SELLER_CONTROLS[1]?.body).toContain("0% to 20%");
  });

  test("the new-buyer and jury thresholds are the ones the server checks", () => {
    expect(P2P_FACTS.newBuyerTrades).toBe(NEW_BUYER_TRADES);
    expect(fns).toContain(`myCount < ${P2P_FACTS.newBuyerTrades} && data.fiat > newBuyerMax`);
    expect(fns).toContain(`(count ?? 0) >= ${P2P_FACTS.juryTrades}`);
    expect(fns).toContain(`(count ?? 0) < ${P2P_FACTS.juryTrades}) throw new Error("Jurors need`);
  });

  test("the app connection numbers match what the open API reports", () => {
    const info = publicP2pInfo();
    expect(P2P_FACTS.feedPerMinute).toBe(info.rateLimit.requestsPerMinute);
    expect(P2P_FACTS.feedCacheSeconds).toBe(info.offers.cacheSeconds);
    expect(P2P_FACTS.feedMaxRows).toBe(info.offers.maxRows);
    expect(P2P_FACTS.feedFilters).toBe(P2P_FILTERS.length);
    expect(info.assets.filter((a) => a.outsideDelivery).map((a) => a.asset)).toEqual([P2P_FACTS.outsideDeliveryAsset]);
  });

  test("Bitcoin is described the way it actually settles", () => {
    expect(P2P_ASSETS.BTC.leg).toBe("btc");
    expect(P2P_STRAIGHT_TALK.join(" ")).toContain("real Bitcoin, sent on the Bitcoin network");
    expect(P2P_STRAIGHT_TALK.join(" ")).not.toMatch(/wBTC/i);
  });

  test("nothing in the guide promises a return", async () => {
    const all = JSON.stringify(await import("./p2p-guide"));
    expect(all).not.toMatch(/guarantee[ds]? (profit|return)|risk-free|!"/i);
  });
});
