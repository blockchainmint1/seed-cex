import { describe, expect, test } from "bun:test";
import { filterPublicOffers, p2pBuyUrl, parseOffersQuery, publicOffer, publicP2pInfo } from "./p2p-public";

const internal = {
  id: "0b0e6f0a-1111-4222-8333-444455556666",
  seller_id: "member-uuid",
  asset: "TSD",
  side: "sell" as const,
  price: 1.01,
  priceMode: "fixed",
  marginPct: 0,
  feePct: 1,
  minFiat: 20,
  maxFiat: 500,
  methods: ["Zelle", "Cash in person"],
  terms: "Text me at 555-0100",
  windowMinutes: 30,
  fundsOk: true,
  verified_balance: 950,
  availableUsd: 959.5,
  seller: {
    handle: "green_thumb",
    hasProfile: true,
    online: true,
    postalCode: "78701",
    lastSeen: "2026-12-15T00:00:00Z",
    hmeMember: true,
    stats: { trades: 12, score: 91, volumeUsd: 4000, flags: 0 },
  },
  rank: 99,
};

describe("public marketplace feed", () => {
  test("carries exactly the agreed fields and nothing private", () => {
    expect(publicOffer(internal)).toEqual({
      id: internal.id,
      asset: "TSD",
      side: "sell",
      price: 1.01,
      feePct: 1,
      minFiat: 20,
      maxFiat: 500,
      methods: ["Zelle", "Cash in person"],
      url: `https://seeds.honest.money/p2p?asset=TSD&offer=${internal.id}`,
      currency: "USD",
      payWindowMinutes: 30,
      buyerRules: { minTrades: 0, newBuyersAllowed: true, newBuyerMaxFiat: null },
      seller: { handle: "green_thumb", online: true, postalCode: "78701", trades: 12, score: 91, url: "https://seeds.honest.money/p2p/seller/green_thumb", completionPct: 100, feedback: { positive: 0, negative: 0, positivePct: null }, avgReleaseMinutes: null, avgResponseMinutes: null, fundFlags: 0 },
    });
    const text = JSON.stringify(publicOffer(internal));
    for (const secret of ["member-uuid", "555-0100", "950", "959.5", "2026-12-15", "volumeUsd"]) expect(text).not.toContain(secret);
  });

  test("normalizes an optional postal code and never passes through an invalid one", () => {
    expect(publicOffer({ ...internal, seller: { ...internal.seller, postalCode: " sw1a  1aa " } })?.seller.postalCode).toBe("SW1A 1AA");
    expect(publicOffer({ ...internal, seller: { ...internal.seller, postalCode: "not<script>" } })?.seller.postalCode).toBeNull();
    expect(publicOffer({ ...internal, seller: { ...internal.seller, postalCode: null } })?.seller.postalCode).toBeNull();
  });

  test("leaves out sellers with no public seller page", () => {
    expect(publicOffer({ ...internal, seller: { ...internal.seller, hasProfile: false } })).toBeNull();
    expect(publicOffer({ ...internal, seller: { ...internal.seller, handle: "Jane Doe" } })).toBeNull();
    expect(publicOffer({ ...internal, seller: { ...internal.seller, handle: "a/../b" } })).toBeNull();
  });

  test("leaves out ads with a range or price that can't be shown", () => {
    expect(publicOffer({ ...internal, price: NaN })).toBeNull();
    expect(publicOffer({ ...internal, maxFiat: 10 })).toBeNull();
    expect(publicOffer({ ...internal, maxFiat: 0, minFiat: 0 })).toBeNull();
  });
});

describe("open app API", () => {
  const q = (s: string) => parseOffersQuery(new URLSearchParams(s));
  const ADDR = "TtPq1FmqHKduk2qDtk67v62KT1itPfjvQo";

  test("defaults to every coin's sell ads, up to 200 rows", () => {
    expect(q("")).toEqual({ ok: true, query: { side: "sell", onlineOnly: false, limit: 200, where: {} } });
  });
  test("reads every filter, forgiving letter case", () => {
    expect(q("asset=tsd&side=BUY&method=zelle&amount=250.50&online=true&limit=5")).toEqual({
      ok: true,
      query: { side: "buy", asset: "TSD", method: "Zelle", amount: 250.5, onlineOnly: true, limit: 5, where: {} },
    });
  });
  test("a seller's own payment method name is passed through as typed", () => {
    expect(q("method=KAST")).toEqual({ ok: true, query: { side: "sell", method: "KAST", onlineOnly: false, limit: 200, where: {} } });
  });
  test("refuses values it does not know instead of guessing", () => {
    for (const bad of ["side=both", "asset=DOGE", "method=%7Bx%2Cy%7D", "method=%22a%22", "amount=-5", "amount=0", "amount=1e9", "amount=abc", "online=yes", "limit=0", "limit=201", "limit=2.5"])
      expect(q(bad).ok).toBe(false);
  });

  test("buy links are always on the Seeds address and drop malformed parts", () => {
    expect(p2pBuyUrl({ asset: "tsd", offer: internal.id, to: ADDR, app: "my-wallet" })).toBe(
      `https://seeds.honest.money/p2p?asset=TSD&offer=${internal.id}&to=${ADDR}&app=my-wallet`,
    );
    expect(p2pBuyUrl({ asset: "//evil.example", offer: "x", to: "0xabc", app: "Bad App" })).toBe("https://seeds.honest.money/p2p");
  });

  test("marketplace details say only TSD can be delivered outside Seeds and carry no member data", () => {
    const info = publicP2pInfo();
    expect(info.assets.filter((a) => a.outsideDelivery).map((a) => a.asset)).toEqual(["TSD"]);
    expect(info.rateLimit.requestsPerMinute).toBe(60);
    expect(info.offers.cacheSeconds).toBe(60);
    expect(info.paymentMethods).toContain("Zelle");
  });

  test("refuses filter values it does not know", () => {
    for (const bad of ["currency=EUR", "minScore=101", "minScore=-1", "maxReleaseMinutes=abc", "minSellerTrades=2.5", "newBuyers=yes", "buyerTrades=1e3"])
      expect(q(bad).ok).toBe(false);
    expect(q("currency=usd&maxReleaseMinutes=10&minFeedbackPct=95&newBuyers=true&buyerTrades=0")).toEqual({
      ok: true,
      query: { side: "sell", onlineOnly: false, limit: 200, where: { maxReleaseMinutes: 10, minFeedbackPct: 95, newBuyers: true, buyerTrades: 0 } },
    });
  });
});

describe("seller record and buyer rules", () => {
  const stats = { trades: 12, score: 91, completionRate: 0.923, positive: 19, negative: 1, avgReleaseMin: 7.26, avgResponseMin: 2, flags: 0 };
  const fast = publicOffer({ ...internal, newBuyerMax: 100, minTrades: 0, seller: { ...internal.seller, stats } })!;
  const slow = publicOffer({ ...internal, id: "slow", minTrades: 5, newBuyerMax: 0, seller: { ...internal.seller, stats: { ...stats, avgReleaseMin: 45, positive: 3, negative: 2 } } })!;
  const fresh = publicOffer({ ...internal, id: "fresh", seller: { ...internal.seller, stats: { trades: 0, score: 55 } } })!;
  const all = [fast, slow, fresh];
  const ids = (l: typeof all) => l.map((o) => o.id);

  test("a row carries currency, pay window, buyer rules and the seller's record", () => {
    expect(fast.currency).toBe("USD");
    expect(fast.payWindowMinutes).toBe(30);
    expect(fast.buyerRules).toEqual({ minTrades: 0, newBuyersAllowed: true, newBuyerMaxFiat: 100 });
    expect(slow.buyerRules).toEqual({ minTrades: 5, newBuyersAllowed: false, newBuyerMaxFiat: null });
    expect(fast.seller.feedback).toEqual({ positive: 19, negative: 1, positivePct: 95 });
    expect(fast.seller.avgReleaseMinutes).toBe(7.3);
    expect(fast.seller.completionPct).toBe(92);
    expect(fresh.seller.avgReleaseMinutes).toBeNull();
    expect(fresh.seller.feedback.positivePct).toBeNull();
    expect(JSON.stringify(fast)).not.toMatch(/volume|verified|555-0100|member-uuid/);
  });
  test("a shop asking for delivery within 10 minutes gets only sellers proven that fast", () => {
    expect(ids(filterPublicOffers(all, { maxReleaseMinutes: 10 }))).toEqual([fast.id]);
    expect(ids(filterPublicOffers(all, { maxReleaseMinutes: 60 }))).toEqual([fast.id, "slow"]);
  });
  test("feedback filter leaves out sellers with no feedback", () => {
    expect(ids(filterPublicOffers(all, { minFeedbackPct: 90 }))).toEqual([fast.id]);
    expect(ids(filterPublicOffers(all, { minFeedbackPct: 50 }))).toEqual([fast.id, "slow"]);
  });
  test("first-time trader rules: allow, not allow, and the new-buyer limit", () => {
    expect(ids(filterPublicOffers(all, { newBuyers: true }))).toEqual([fast.id, "fresh"]);
    expect(ids(filterPublicOffers(all, { newBuyers: false }))).toEqual(["slow"]);
    expect(ids(filterPublicOffers(all, { buyerTrades: 0 }, 250))).toEqual(["fresh"]);
    expect(ids(filterPublicOffers(all, { buyerTrades: 0 }, 80))).toEqual([fast.id, "fresh"]);
    expect(ids(filterPublicOffers(all, { buyerTrades: 5 }, 250))).toEqual([fast.id, "slow", "fresh"]);
  });
  test("no filters returns every row unchanged", () => {
    expect(filterPublicOffers(all, {})).toEqual(all);
  });
});
