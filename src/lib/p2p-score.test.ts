import { expect, test } from "bun:test";
import { releasedForSeller, sellerLostDispute } from "./p2p-score";

const seller = "seller-1", buyer = "buyer-1";

test("QA-0144: a release the seller asked the team for is not a lost dispute", () => {
  const t = { seller_id: seller, resolution: "release_by_arbitration", disputed_by: seller };
  expect(sellerLostDispute(t, false)).toBe(false);
  expect(releasedForSeller(t, false)).toBe(true);
});

test("a release forced after a recorded Seeds error is not a lost dispute, whoever opened it", () => {
  const t = { seller_id: seller, resolution: "release_by_arbitration", disputed_by: buyer };
  expect(sellerLostDispute(t, true)).toBe(false);
});

test("a buyer's dispute the team had to release still counts against the seller", () => {
  expect(sellerLostDispute({ seller_id: seller, resolution: "release_by_arbitration", disputed_by: buyer }, false)).toBe(true);
  expect(sellerLostDispute({ seller_id: seller, resolution: "release_by_arbitration", disputed_by: null }, false)).toBe(true);
});

test("ordinary releases and cancellations are neither", () => {
  for (const resolution of [null, "seller_cancelled", "buyer_cancelled"]) {
    expect(sellerLostDispute({ seller_id: seller, resolution, disputed_by: seller }, true)).toBe(false);
    expect(releasedForSeller({ seller_id: seller, resolution, disputed_by: seller }, true)).toBe(false);
  }
});
