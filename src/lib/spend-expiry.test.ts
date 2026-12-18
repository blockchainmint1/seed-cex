import { describe, expect, test as it } from "bun:test";
import {
  SPEND_ENDED_MESSAGE, activityLine, expiryFromChoice, extendButtonData, extendDecision, extendSignatureOk, extendedExpiry,
  noKeyMessage, parseExtendData, reminderDue, spendStage, timeLeft,
} from "./spend-expiry";

const KEY = "test-key";
const LINK = "0f8fad5b-d9cb-469f-a165-70867728950e";
const USER = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const NOW = Date.parse("2026-12-18T15:00:00Z");
const H = 3600_000, D = 24 * H;
const at = (ms: number) => new Date(ms).toISOString();

describe("choosing an end date", () => {
  it("is optional: never means no end date", () => expect(expiryFromChoice(0, NOW)).toBeNull());
  it("7, 30 and 90 days count from now", () => {
    expect(expiryFromChoice(7, NOW)).toBe("2026-12-25T15:00:00.000Z");
    expect(expiryFromChoice(30, NOW)).toBe("2027-01-17T15:00:00.000Z");
    expect(expiryFromChoice(90, NOW)).toBe(at(NOW + 90 * D));
  });
  it("refuses any other length", () => {
    expect(() => expiryFromChoice(365, NOW)).toThrow();
    expect(() => expiryFromChoice(-7, NOW)).toThrow();
    expect(() => expiryFromChoice(1.5, NOW)).toThrow();
  });
});

describe("extending", () => {
  it("adds 7 or 30 days to the scheduled end", () => {
    expect(extendedExpiry(at(NOW + 2 * D), 7, NOW)).toBe(at(NOW + 9 * D));
    expect(extendedExpiry(at(NOW + 2 * D), 30, NOW)).toBe(at(NOW + 32 * D));
  });
  it("counts from now when the end time has already passed", () =>
    expect(extendedExpiry(at(NOW - 3 * H), 7, NOW)).toBe(at(NOW + 7 * D)));
  it("refuses other lengths", () => {
    expect(() => extendedExpiry(at(NOW + D), 90, NOW)).toThrow();
    expect(() => extendedExpiry(at(NOW + D), 0, NOW)).toThrow();
  });
});

describe("stage", () => {
  const base = { expiredAt: null, hasKey: true, nowMs: NOW };
  it("no end date = never", () => expect(spendStage({ ...base, expiresAt: null })).toBe("never"));
  it("a later end date = scheduled", () => expect(spendStage({ ...base, expiresAt: at(NOW + D) })).toBe("scheduled"));
  it("time up but key still held = waiting for trades", () => expect(spendStage({ ...base, expiresAt: at(NOW - 1) })).toBe("waiting"));
  it("key erased by expiry = ended", () => expect(spendStage({ expiresAt: at(NOW - D), expiredAt: at(NOW - D), hasKey: false, nowMs: NOW })).toBe("ended"));
});

describe("reminders", () => {
  it("nothing more than 48 hours ahead", () => expect(reminderDue({ expiresAt: at(NOW + 49 * H), alertedAt: null, nowMs: NOW })).toBeNull());
  it("first reminder inside 48 hours, once", () => {
    expect(reminderDue({ expiresAt: at(NOW + 47 * H), alertedAt: null, nowMs: NOW })).toBe("first");
    expect(reminderDue({ expiresAt: at(NOW + 40 * H), alertedAt: at(NOW - 7 * H), nowMs: NOW })).toBeNull();
  });
  it("last call inside 6 hours, once", () => {
    expect(reminderDue({ expiresAt: at(NOW + 5 * H), alertedAt: at(NOW - 40 * H), nowMs: NOW })).toBe("last");
    expect(reminderDue({ expiresAt: at(NOW + 5 * H), alertedAt: at(NOW - 10 * 60_000), nowMs: NOW })).toBeNull();
    expect(reminderDue({ expiresAt: at(NOW + 5 * H), alertedAt: null, nowMs: NOW })).toBe("last");
  });
  it("nothing once the time has passed", () => expect(reminderDue({ expiresAt: at(NOW - 1), alertedAt: null, nowMs: NOW })).toBeNull());
});

describe("wording", () => {
  it("lists what is open", () => {
    expect(activityLine({ openOrders: 2, p2pListings: 1, running: 0 })).toBe("2 open orders and 1 P2P listing");
    expect(activityLine({ openOrders: 1, p2pListings: 3, running: 1 })).toBe("1 open order, 3 P2P listings and 1 trade or swap in progress");
    expect(activityLine({ openOrders: 0, p2pListings: 0, running: 0 })).toBeNull();
  });
  it("time left", () => {
    expect(timeLeft(at(NOW + 47 * H), NOW)).toBe("in 2 days");
    expect(timeLeft(at(NOW + 5 * H), NOW)).toBe("in 5 hours");
    expect(timeLeft(at(NOW + 20 * 60_000), NOW)).toBe("in under an hour");
  });
  it("an erased key is called ended access, not approve mode", () => {
    expect(noKeyMessage({ mode: "access", hasKey: false }, "approve wording")).toBe(SPEND_ENDED_MESSAGE);
    expect(noKeyMessage({ mode: "approve", hasKey: false }, "approve wording")).toBe("approve wording");
    expect(noKeyMessage({ mode: "access", hasKey: true }, "x")).toBe("x");
  });
});

describe("Telegram extend buttons", () => {
  const END = at(NOW + 40 * H);
  it("fit Telegram's 64-byte limit", async () => {
    for (const c of [7, 30, 0] as const) expect((await extendButtonData(KEY, c, LINK, USER, END)).length).toBeLessThanOrEqual(64);
  });
  it("a genuine button checks out for its owner and end date", async () => {
    const d = parseExtendData(await extendButtonData(KEY, 30, LINK, USER, END))!;
    expect(d.choice).toBe(30);
    expect(await extendSignatureOk(KEY, d, USER, END)).toBe(true);
  });
  it("fails for another member or another link", async () => {
    const data = await extendButtonData(KEY, 7, LINK, USER, END);
    expect(await extendSignatureOk(KEY, parseExtendData(data)!, "11111111-1111-4111-8111-111111111111", END)).toBe(false);
    expect(await extendSignatureOk(KEY, parseExtendData(data.replace(LINK, "9b2f4d1e-1111-4222-8333-444455556666"))!, USER, END)).toBe(false);
  });
  it("a 7-day button can't be relabelled into 30 days", async () => {
    const forged = parseExtendData((await extendButtonData(KEY, 7, LINK, USER, END)).replace(/^xe7/, "xe3"))!;
    expect(await extendSignatureOk(KEY, forged, USER, END)).toBe(false);
  });
  it("stops working once the end date has moved, so taps can't stack", async () => {
    const d = parseExtendData(await extendButtonData(KEY, 7, LINK, USER, END))!;
    expect(await extendSignatureOk(KEY, d, USER, extendedExpiry(END, 7, NOW))).toBe(false);
    expect(await extendSignatureOk(KEY, d, USER, null)).toBe(false);
  });
  it("rejects malformed data", () => {
    expect(parseExtendData("xe9:" + LINK + ":aaaaaaaaaaaaaaaa")).toBeNull();
    expect(parseExtendData("xe7:nope:aaaaaaaaaaaaaaaa")).toBeNull();
    expect(parseExtendData(`xe7:${LINK}:short`)).toBeNull();
    expect(parseExtendData(42)).toBeNull();
  });

  const ok = { choice: 7 as const, signatureOk: true, privateChat: true, tapChatId: "55", ownerChatId: "55", ownerChatTrusted: true, linkActive: true, hasKey: true };
  it("the owner's trusted private chat may extend", () => expect(extendDecision(ok)).toBe("extend"));
  it("'let it end' changes nothing", () => expect(extendDecision({ ...ok, choice: 0 })).toBe("keep"));
  it("another chat, a group or an unconfirmed chat is refused", () => {
    expect(extendDecision({ ...ok, tapChatId: "56" })).toBe("refuse");
    expect(extendDecision({ ...ok, privateChat: false })).toBe("refuse");
    expect(extendDecision({ ...ok, ownerChatTrusted: false })).toBe("refuse");
    expect(extendDecision({ ...ok, ownerChatId: null })).toBe("refuse");
  });
  it("a tap can never bring back an erased key or a revoked link", () => {
    expect(extendDecision({ ...ok, hasKey: false })).toBe("ended");
    expect(extendDecision({ ...ok, linkActive: false })).toBe("ended");
  });
  it("an out-of-date button does nothing", () => expect(extendDecision({ ...ok, signatureOk: false })).toBe("stale"));
});
