import { describe, expect, test as it } from "bun:test";
import { validateDetails, normalizeEmail, SEAT_CAPACITY, DEPOSIT_USD, canCancelSeat, canConfirmSeat, confirmedClassSeat, classMaterialsAccess, sharedMaterialsSeat } from "./ignite-registration";

const ok = { fullName: "Ada Lovelace", email: "Ada@Example.com ", countryCode: "+1", phone: "555 123 4567", marketingOptIn: false };

describe("private class meeting access", () => {
  it("allows an admin without a class registration", () => {
    expect(classMaterialsAccess(confirmedClassSeat(null, "ignite-id"), true)).toBe(true);
  });
  it("keeps confirmed student access without an admin role", () => {
    expect(classMaterialsAccess(confirmedClassSeat({ status: "confirmed", class_id: "ignite-id" }, "ignite-id"), false)).toBe(true);
  });
  it("does not give ordinary nonregistrants access", () => {
    expect(classMaterialsAccess(confirmedClassSeat(null, "ignite-id"), false)).toBe(false);
  });
  it("allows a confirmed registrant of the viewed class", () => {
    expect(confirmedClassSeat({ status: "confirmed", class_id: "ignite-id" }, "ignite-id")).toBe(true);
  });
  it("refuses absent, unpaid, cancelled and other-class seats", () => {
    expect(confirmedClassSeat(null, "ignite-id")).toBe(false);
    for (const status of ["pending", "underpaid", "expired", "canceled"]) {
      expect(confirmedClassSeat({ status, class_id: "ignite-id" }, "ignite-id")).toBe(false);
    }
    expect(confirmedClassSeat({ status: "confirmed", class_id: "spark-id" }, "ignite-id")).toBe(false);
    expect(confirmedClassSeat({ status: "confirmed", class_id: null }, null)).toBe(false);
  });
});

describe("registration rules", () => {
  it("caps the class at 100 seats", () => expect(SEAT_CAPACITY).toBe(100));
  it("deposit is $400", () => expect(DEPOSIT_USD).toBe(400));
  it("accepts valid details", () => expect(validateDetails(ok)).toEqual({}));
  it("rejects bad email", () => expect(validateDetails({ ...ok, email: "nope" }).email).toBeDefined());
  it("rejects short phone", () => expect(validateDetails({ ...ok, phone: "12" }).phone).toBeDefined());
  it("normalizes email for dedupe", () => expect(normalizeEmail(" Ada@Example.COM ")).toBe("ada@example.com"));
});

import { SCHEDULE_START_UTC, SCHEDULE_END_UTC } from "./ignite-registration";
describe("schedule", () => {
  it("starts Nov 30 2026 at 5:00 PM CST", () => expect(new Date(SCHEDULE_START_UTC).getTime()).toBe(Date.parse("2026-11-30T17:00:00-06:00")));
  it("last session ends Dec 4 at 6:30 PM CST, 90 min after start", () => {
    const end = new Date(SCHEDULE_END_UTC).getTime();
    expect(end).toBe(Date.parse("2026-12-04T18:30:00-06:00"));
    expect(end - Date.parse("2026-12-04T17:00:00-06:00")).toBe(90 * 60000);
  });
});

describe("seat cancel rules", () => {
  it("a cancelled (refunded) seat can't be re-confirmed by a late payment", () => expect(canConfirmSeat("canceled")).toBe(false));
  it("a pending seat can still be confirmed", () => expect(canConfirmSeat("pending")).toBe(true));
  it("a confirmed seat can be cancelled by an admin", () => expect(canCancelSeat("confirmed")).toBe(true));
  it("an already-cancelled seat can't be cancelled twice", () => expect(canCancelSeat("canceled")).toBe(false));
});

describe("payment on an earlier checkout", () => {
  it("a seat's own order id names the seat; Peer Pay and other ids don't", async () => {
    const { registrationIdFromOrderId } = await import("./ignite-registration");
    expect(registrationIdFromOrderId("ignite-1c0055db-f485-4607-a279-331afa03e0cb")).toBe("1c0055db-f485-4607-a279-331afa03e0cb");
    expect(registrationIdFromOrderId("ignite-peer-f873f02c-cb43-4bd4-b18a-471f6cee4fef")).toBeNull();
    expect(registrationIdFromOrderId("list-1c0055db-f485-4607-a279-331afa03e0cb")).toBeNull();
    expect(registrationIdFromOrderId(null)).toBeNull();
  });
});

describe("shared class materials", () => {
  it("a paid Spark seat opens Ignite materials", () => {
    expect(sharedMaterialsSeat({ status: "confirmed" }, "spark", "ignite")).toBe(true);
  });
  it("an unpaid Spark seat does not", () => {
    expect(sharedMaterialsSeat({ status: "pending" }, "spark", "ignite")).toBe(false);
  });
  it("an Ignite seat does not open Spark materials", () => {
    expect(sharedMaterialsSeat({ status: "confirmed" }, "ignite", "spark")).toBe(false);
  });
});
