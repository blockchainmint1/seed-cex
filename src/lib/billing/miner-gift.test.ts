import { describe, expect, test } from "bun:test";
import { addMinerGiftSummaries, MINER_GIFT_GROUP, nextMinerBatch, hadMinerGift, MINER_GIFT_NOTE, minerGiftMessage, minerTotalMhs, qualifiesForMinerGift } from "./miner-gift";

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
    const m = minerGiftMessage({ checked: 249, qualified: 232, given: 232, alreadyGiven: 0, alreadyCovered: 0, unanswered: 0, next: null, until: "2027-01-17T20:00:00.000Z" });
    expect(m).toBe("232 miners got Seeds Pro free until 2027-01-17. 232 of the 249 Honest.Money members checked have 100+ MH/s.");
  });

  // Audit MG1: with more than one group of members, every member must be reached and none asked twice in a press.
  test("a press walks the whole list: 1,500 members, some already gifted, all others asked exactly once", () => {
    const all = Array.from({ length: 1500 }, (_, i) => ({ id: String(i).padStart(5, "0") }));
    const had = new Set(all.filter((_, i) => i % 7 === 0).map((m) => m.id));
    const PAGE = 1000;
    const asked: string[] = [];
    let groups = 0;
    for (let cursor: string | null = null; ; ) {
      // one server call
      const group: string[] = [];
      let after: string | null = cursor;
      let next: string | null = null;
      for (;;) {
        const page = all.filter((m) => after === null || m.id > after).slice(0, PAGE);
        const step = nextMinerBatch(page, (m) => !had.has(m.id), MINER_GIFT_GROUP - group.length);
        group.push(...step.take.map((m) => m.id));
        if (step.lastSeen) after = step.lastSeen;
        if (group.length >= MINER_GIFT_GROUP) { next = after; break; }
        if (page.length === 0 || !step.lastSeen) break;
      }
      expect(group.length).toBeLessThanOrEqual(MINER_GIFT_GROUP);
      asked.push(...group);
      groups += 1;
      cursor = next;
      if (!cursor || groups > 50) break;
    }
    expect(groups).toBeGreaterThan(2);
    expect(new Set(asked).size).toBe(asked.length);
    expect(asked.length).toBe(1500 - had.size);
    expect(asked.some((id) => had.has(id))).toBe(false);
  });

  test("the groups of one press add up to one summary", () => {
    const g = (given: number, next: string | null) => ({ checked: 300, qualified: given, given, alreadyGiven: 232, alreadyCovered: 1, unanswered: 2, next, until: "2027-01-17T20:00:00.000Z" });
    const t = addMinerGiftSummaries(addMinerGiftSummaries(null, g(10, "a")), { ...g(5, null), alreadyGiven: 242 });
    expect(t).toMatchObject({ checked: 600, given: 15, qualified: 15, alreadyGiven: 232, alreadyCovered: 2, unanswered: 4, next: null });
    expect(minerGiftMessage(g(1, "a"))).toContain("press again to finish");
  });
});
