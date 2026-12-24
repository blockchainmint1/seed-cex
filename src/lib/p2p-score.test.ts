import { expect, test } from "bun:test";
import { releasedForSeller, sellerLostDispute } from "./p2p-score";

const seller = "seller-1";
const buyer = "buyer-1";

test("the admin's recorded ruling decides: for the seller is not a lost dispute", () => {
  const t = { seller_id: seller, resolution: "release_by_arbitration", disputed_by: buyer, release_for_seller: true };
  expect(sellerLostDispute(t)).toBe(false);
  expect(releasedForSeller(t)).toBe(true);
});

test("the admin's recorded ruling decides: against the seller is a lost dispute", () => {
  const t = { seller_id: seller, resolution: "release_by_arbitration", disputed_by: seller, release_for_seller: false };
  expect(sellerLostDispute(t)).toBe(true);
  expect(releasedForSeller(t)).toBe(false);
});

test("a seller can no longer keep a clean score by opening the case first", () => {
  const t = { seller_id: seller, resolution: "release_by_arbitration", disputed_by: seller, release_for_seller: false };
  expect(sellerLostDispute(t)).toBe(true);
});

test("a case closed before the ruling field existed falls back to the evidence on the trade", () => {
  // QA-0144: the seller opened the case to get help, so the team's release is not a loss.
  expect(sellerLostDispute({ seller_id: seller, resolution: "release_by_arbitration", disputed_by: seller })).toBe(false);
  expect(releasedForSeller({ seller_id: seller, resolution: "release_by_arbitration", disputed_by: seller })).toBe(true);
  // The buyer opened it and the team released: still a lost dispute.
  expect(sellerLostDispute({ seller_id: seller, resolution: "release_by_arbitration", disputed_by: buyer, release_for_seller: null })).toBe(true);
});

test("ordinary releases and cancellations are neither", () => {
  for (const resolution of [null, "seller_cancelled", "buyer_cancelled"]) {
    expect(sellerLostDispute({ seller_id: seller, resolution, disputed_by: seller, release_for_seller: false })).toBe(false);
    expect(releasedForSeller({ seller_id: seller, resolution, disputed_by: seller, release_for_seller: true })).toBe(false);
  }
});
