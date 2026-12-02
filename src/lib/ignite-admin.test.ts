import { describe, expect, test } from "bun:test";
import { checkoutLapsed, filterIgniteRows, hideBlock, paragraphs, personalize, reminderBlock, sortIgniteRows, validateMessage, REMINDER_COOLDOWN_HOURS } from "./ignite-admin";

const NOW = Date.parse("2026-11-18T20:00:00Z");

describe("payment reminders", () => {
  test("an unpaid seat with no reminder yet can get one", () => {
    expect(reminderBlock("pending", null, NOW)).toBeNull();
    expect(reminderBlock("expired", null, NOW)).toBeNull();
    expect(reminderBlock("underpaid", null, NOW)).toBeNull();
  });
  test("paid and cancelled seats never get a payment link", () => {
    expect(reminderBlock("confirmed", null, NOW)).toBe("Already paid.");
    expect(reminderBlock("canceled", null, NOW)).toBe("Seat was cancelled.");
  });
  test("one reminder per 12 hours per person", () => {
    expect(REMINDER_COOLDOWN_HOURS).toBe(12);
    expect(reminderBlock("pending", new Date(NOW - 11 * 3_600_000).toISOString(), NOW)).toContain("1 hour");
    expect(reminderBlock("pending", new Date(NOW - 12 * 3_600_000).toISOString(), NOW)).toBeNull();
  });
});

describe("admin messages", () => {
  test("subject and body are required", () => {
    expect(validateMessage({ subject: "", body: "" })).toEqual({ subject: "Add a subject.", body: "Write a short message." });
    expect(validateMessage({ subject: "Zoom link", body: "Here is the link for Monday." })).toEqual({});
  });
  test("{first} becomes the registrant's first name", () => {
    expect(personalize("Hi {first}, see you Monday", "Jennifer Hommel")).toBe("Hi Jennifer, see you Monday");
  });
  test("blank lines split paragraphs", () => {
    expect(paragraphs("One\n\nTwo\nstill two\n\n\nThree")).toEqual(["One", "Two\nstill two", "Three"]);
  });
});

const row = (o: Partial<Parameters<typeof filterIgniteRows>[0][number]>) => ({
  fullName: "A", email: "a@x.com", phone: "+1 5", status: "pending", refCode: null, payerName: null,
  createdAt: "2026-11-18T10:00:00Z", paidUsd: null, lastEmailedAt: null, ...o,
});

describe("registrant table", () => {
  const rows = [
    row({ fullName: "Mel", status: "confirmed", paidUsd: 400, createdAt: "2026-11-17T10:00:00Z" }),
    row({ fullName: "jennifer", email: "jen@x.com", status: "expired" }),
    row({ fullName: "Shauna", status: "canceled", refCode: "bobby" }),
  ];
  test("search finds by name, email or referrer", () => {
    expect(filterIgniteRows(rows, "JEN", "all").map((r) => r.fullName)).toEqual(["jennifer"]);
    expect(filterIgniteRows(rows, "bobby", "all").map((r) => r.fullName)).toEqual(["Shauna"]);
  });
  test("'unpaid' shows only seats that still owe the deposit", () => {
    expect(filterIgniteRows(rows, "", "unpaid").map((r) => r.fullName)).toEqual(["jennifer"]);
  });
  test("sorting by name ignores capital letters", () => {
    expect(sortIgniteRows(rows, "fullName", "asc").map((r) => r.fullName)).toEqual(["jennifer", "Mel", "Shauna"]);
  });
  test("empty values stay at the bottom both ways", () => {
    expect(sortIgniteRows(rows, "paidUsd", "asc")[0]!.fullName).toBe("Mel");
    expect(sortIgniteRows(rows, "paidUsd", "desc")[0]!.fullName).toBe("Mel");
  });
  test("sorting by status puts paid seats first", () => {
    expect(sortIgniteRows(rows, "status", "asc").map((r) => r.status)).toEqual(["confirmed", "expired", "canceled"]);
  });
});

describe("hiding sign-ups from the Registrants list", () => {
  test("paid and short-paid seats can never be hidden", () => {
    expect(hideBlock("confirmed", null, NOW)).not.toBeNull();
    expect(hideBlock("underpaid", null, NOW)).not.toBeNull();
  });
  test("cancelled and old unpaid sign-ups can be hidden", () => {
    expect(hideBlock("canceled", null, NOW)).toBeNull();
    expect(hideBlock("pending", new Date(NOW - 60_000).toISOString(), NOW)).toBeNull();
    expect(hideBlock("pending", null, NOW)).toBeNull();
  });
  test("someone paying right now stays on the list", () => {
    expect(hideBlock("pending", new Date(NOW + 60_000).toISOString(), NOW)).toBe("They have a checkout open right now.");
  });
});

describe("expired checkouts move to the interest list", () => {
  const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
  const base = { status: "pending", updatedAt: ago(90), peerLinkExpiresAt: null };
  test("a checkout that ran out more than 5 minutes ago moves", () => {
    expect(checkoutLapsed({ ...base, invoiceExpiresAt: ago(6) }, NOW)).toBe(true);
  });
  test("a checkout still open, or only just expired, stays", () => {
    expect(checkoutLapsed({ ...base, invoiceExpiresAt: ago(-10) }, NOW)).toBe(false);
    expect(checkoutLapsed({ ...base, invoiceExpiresAt: ago(4) }, NOW)).toBe(false);
  });
  test("an open friend Peer Pay link keeps the sign-up on the class list", () => {
    expect(checkoutLapsed({ ...base, invoiceExpiresAt: null, peerLinkExpiresAt: ago(-60) }, NOW)).toBe(false);
    expect(checkoutLapsed({ ...base, invoiceExpiresAt: null, peerLinkExpiresAt: ago(1) }, NOW)).toBe(true);
  });
  test("someone who just filled in the form isn't moved before their checkout opens", () => {
    expect(checkoutLapsed({ ...base, invoiceExpiresAt: null, updatedAt: ago(1) }, NOW)).toBe(false);
  });
  test("paid, short-paid and cancelled seats are never moved", () => {
    for (const status of ["confirmed", "underpaid", "canceled"]) expect(checkoutLapsed({ ...base, status, invoiceExpiresAt: ago(60) }, NOW)).toBe(false);
  });
});

import { payoutText } from "./ignite-admin";
describe("payout text", () => {
  const rows = [
    { fullName: "A", email: "a@x", status: "confirmed", tsdAddress: "T1", evmAddress: "0x1" },
    { fullName: "B", email: "b@x", status: "pending", tsdAddress: "T2", evmAddress: "0x2" },
    { fullName: "C", email: "c@x", status: "confirmed", tsdAddress: null, evmAddress: null },
    { fullName: "D", email: "d@x", status: "confirmed", tsdAddress: "T4", evmAddress: "0x4" },
  ];
  test("TSD contains only wallet,amount lines at 390 each", () => {
    expect(payoutText(rows, "TSD", "390")).toBe("T1,390\nT4,390");
  });
  test("ETH contains only EVM wallet,amount lines at 0.006 each", () => {
    expect(payoutText(rows, "ETH", "0.006")).toBe("0x1,0.006\n0x4,0.006");
  });
  test("uses the entered amount and has no empty-wallet lines", () => {
    expect(payoutText(rows, "TSD", " 400 ")).toBe("T1,400\nT4,400");
    expect(payoutText([], "ETH", "0.006")).toBe("");
  });
});
