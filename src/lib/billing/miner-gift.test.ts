import { describe, expect, test } from "bun:test";
import { hadMinerGift, MINER_GIFT_NOTE, minerGiftMessage, minerTotalMhs, qualifiesForMinerGift } from "./miner-gift";

const ID = "affe34e8-891b-41c2-8405-d31df4dadb8c";
const answer = (r: unknown) => ({ ok: true, results: [r] });

describe("miner gift: 100+ MH/s across all chains gets one free month of Pro", () => {
  test("exactly 100 MH/s qualifies, anything under does not", () => {
    expect(qualifiesForMinerGift(100)).toBe(true);
    expect(qualifiesForMinerGift(298660)).toBe(true);
    expect(qualifiesForMinerGift(99.99)).toBe(false);
    expect(qualifiesForMinerGift(10)).toBe(false);
    expect(qualifiesForMinerGift(0)).toBe(false);
  });

  test("hash on different chains adds up (Honest.Money's total), even when one chain hasn't answered", () => {
    const total = minerTotalMhs(ID, answer({ hmeId: ID, found: true, mining: true, totalMhs: 120, complete: false,
      coins: [{ coin: "TXC", recordedMhs: 100 }, { coin: "ISK", recordedMhs: 10, status: "not_connected" }, { coin: "ZCU", recordedMhs: 10 }] }));
    expect(total).toBe(120);
    expect(qualifiesForMinerGift(total)).toBe(true);
  });

  test("no answer is never hash: unknown member, refused call or a broken number all give nothing", () => {
    expect(minerTotalMhs(ID, answer({ hmeId: ID, found: false }))).toBeNull();
    expect(minerTotalMhs(ID, answer({ hmeId: "someone-else", found: true, totalMhs: 500 }))).toBeNull();
    expect(minerTotalMhs(ID, { ok: false, results: [{ hmeId: ID, found: true, totalMhs: 500 }] })).toBeNull();
    expect(minerTotalMhs(ID, answer({ hmeId: ID, found: true, totalMhs: "500" }))).toBeNull();
    expect(minerTotalMhs(ID, answer({ hmeId: ID, found: true, totalMhs: Number.NaN }))).toBeNull();
    expect(minerTotalMhs(ID, null)).toBeNull();
    expect(qualifiesForMinerGift(null)).toBe(false);
  });

  test("the gift is once per member, even after it was ended; other free plans don't use it up", () => {
    expect(hadMinerGift([])).toBe(false);
    expect(hadMinerGift([{ action: "grant", note: "founding seller" }])).toBe(false);
    expect(hadMinerGift([{ action: "end", note: null }, { action: "grant", note: MINER_GIFT_NOTE }])).toBe(true);
  });

  test("the summary says how many got it and never names a member's hash", () => {
    const m = minerGiftMessage({ checked: 249, qualified: 232, given: 232, alreadyGiven: 0, alreadyCovered: 0, unanswered: 0, notChecked: 0, until: "2027-01-17T20:00:00.000Z" });
    expect(m).toBe("232 miners got Seeds Pro free until 2027-01-17. 232 of the 249 Honest.Money members checked have 100+ MH/s.");
  });
});
