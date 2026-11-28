import { describe, expect, it } from "bun:test";
import { terms } from "@/components/deck/terms";

describe("Seeds admin plan terms", () => {
  it("refunds declined listing applications in full", () => {
    expect(terms.listingPolicy.refundIfDeclinedPercent).toBe(100);
  });
  it("does not require market-maker allocations", () => {
    expect(terms.listingPolicy.marketMakerAllocationRequired).toBe(false);
  });
  it("does not require minimum trading volume", () => {
    expect(terms.listingPolicy.minimumVolumeRequired).toBe(false);
  });
  it("excludes HFT, perpetuals, options and margin from the listing pitch", () => {
    expect(terms.listingPolicy.excludedTrading).toEqual(["high-frequency trading", "perpetuals", "options", "margin"]);
  });
  it("charges zero Seeds trading fees", () => {
    expect(terms.tradingFeePercent).toBe(0);
  });
  it("prices Sapling at $10,000", () => {
    expect(terms.listings.find((p) => p.name === "Sapling")?.priceUsd).toBe(10000);
  });
  it("prices Grove at $25,000", () => {
    expect(terms.listings.find((p) => p.name === "Grove")?.priceUsd).toBe(25000);
  });
  it("prices Forest at $50,000", () => {
    expect(terms.listings.find((p) => p.name === "Forest")?.priceUsd).toBe(50000);
  });
  it("allows P2P sellers to set their own fee", () => {
    expect(terms.p2pSellerMayChargeFee).toBe(true);
  });
  it("sets the planned trading launch to November 30, 2026", () => {
    expect(terms.launchDate).toBe("2026-11-30");
  });
  it("returns the $400 class deposit for student trading rather than treating it as revenue", () => {
    expect(terms.classDepositUsd).toBe(400);
    expect(terms.classDepositIsRevenue).toBe(false);
  });
});

describe("website cross-check terms", () => {
  it("includes one TSD market in Sapling", () => {
    expect(terms.listings.find(p => p.name === "Sapling")?.markets).toBe(1);
  });
  it("includes a second market in Grove", () => {
    expect(terms.listings.find(p => p.name === "Grove")?.markets).toBe(2);
  });
  it("includes a 14-day homepage spotlight in Grove", () => {
    expect(terms.listings.find(p => p.name === "Grove")?.spotlightDays).toBe(14);
  });
  it("includes one post-launch trading contest in Grove", () => {
    expect(terms.listings.find(p => p.name === "Grove")?.contests).toBe(1);
  });
  it("offers up to three markets in Forest", () => {
    expect(terms.listings.find(p => p.name === "Forest")?.markets).toBe(3);
  });
  it("includes a 30-day homepage spotlight in Forest", () => {
    expect(terms.listings.find(p => p.name === "Forest")?.spotlightDays).toBe(30);
  });
  it("includes three post-launch trading contests in Forest", () => {
    expect(terms.listings.find(p => p.name === "Forest")?.contests).toBe(3);
  });
  it("SEEDS cold-storage coin is free", () => { expect(terms.coldStorageCoinUsd).toBe(0); });
  it("Spark class costs $99", () => { expect(terms.sparkClassUsd).toBe(99); });
});

describe("manifesto and owner-confirmed product boundaries", () => {
  it("plans launch with both THORChain and Maya Protocol", () => {
    expect(terms.launchProtocols).toEqual(["THORChain", "Maya Protocol"]);
  });
  it("keeps competitions proposed rather than launched", () => {
    expect(terms.competitions.status).toBe("proposed");
  });
  it("uses live order-book trading rather than paper trading for competitions", () => {
    expect(terms.competitions.tradingMode).toBe("live order book");
  });
  it("scores competitions on percentage ROI", () => {
    expect(terms.competitions.scoring).toBe("percentage ROI");
  });
  it("does not invent an unconfirmed recovery window", () => {
    expect(terms.recoveryTimelockHours).toBeNull();
  });
  it("discloses that the locked balance remains in testing", () => {
    expect(terms.lockedBalanceStatus).toBe("in testing");
  });
  it("discloses that approve-every-trade mode is still being built", () => {
    expect(terms.approvalModeStatus).toBe("being built");
  });
  it("discloses instant-access custody of the linked trading pocket", () => {
    expect(terms.instantAccessHasPocketCustody).toBe(true);
  });
});
