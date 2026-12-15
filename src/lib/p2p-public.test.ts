import { describe, expect, test } from "bun:test";
import { publicOffer } from "./p2p-public";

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
      seller: { handle: "green_thumb", online: true, trades: 12, score: 91 },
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
