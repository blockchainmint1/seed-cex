import { describe, expect, test } from "bun:test";
import { p2pBuyUrl, parseOffersQuery, publicOffer, publicP2pInfo } from "./p2p-public";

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
      seller: { handle: "green_thumb", online: true, trades: 12, score: 91, url: "https://seeds.honest.money/p2p/seller/green_thumb" },
    });
    const text = JSON.stringify(publicOffer(internal));
    for (const secret of ["member-uuid", "555-0100", "950", "959.5", "2026-12-15", "volumeUsd"]) expect(text).not.toContain(secret);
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
    expect(q("")).toEqual({ ok: true, query: { side: "sell", onlineOnly: false, limit: 200 } });
  });
  test("reads every filter, forgiving letter case", () => {
    expect(q("asset=tsd&side=BUY&method=zelle&amount=250.50&online=true&limit=5")).toEqual({
      ok: true,
      query: { side: "buy", asset: "TSD", method: "Zelle", amount: 250.5, onlineOnly: true, limit: 5 },
    });
  });
  test("a seller's own payment method name is passed through as typed", () => {
    expect(q("method=KAST")).toEqual({ ok: true, query: { side: "sell", method: "KAST", onlineOnly: false, limit: 200 } });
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
});
