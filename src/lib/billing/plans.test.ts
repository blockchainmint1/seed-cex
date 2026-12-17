import { describe, expect, test } from "bun:test";
import {
  GRACE_DAYS, activePlan, hasPlan, parseSpend, planInvoicePaid, planOrderId, planPrice, planRowFromOrderId,
  planSaleStage, planState, purchaseBlock, purchaseKind, reminderDue, reminderStage, returnedPlanCheckoutId, topupSearch,
  FREE_PLAN, PLANS, YEARLY_MONTHS, canListP2p, planById, planMonths, termLabel,
} from "./plans";

const DAY = 86_400_000;
const now = Date.parse("2027-01-10T00:00:00Z");
const at = (days: number) => new Date(now + days * DAY).toISOString();
const ID = "0b0e3a52-1111-4222-8333-444455556666";

describe("plan prices", () => {
  test("three plans: Seeds Free, Seeds Starter at $9 and Seeds Pro at $99 a month", () => {
    expect([FREE_PLAN.name, ...PLANS.map((p) => p.name)]).toEqual(["Free", "Starter", "Pro"]);
    expect(planPrice("starter", "month")).toBe(9);
    expect(planPrice("pro", "month")).toBe(99);
  });
  test("a year up front is not discounted: pay 12 months, get 13", () => {
    expect(planPrice("starter", "year")).toBe(108);
    expect(planPrice("pro", "year")).toBe(1188);
    expect(planMonths("year")).toBe(13);
    expect(planMonths("month")).toBe(1);
    expect(YEARLY_MONTHS).toBe(13);
    expect(termLabel("year")).toBe("13 months");
  });
  test("Pro is on sale to everyone; Starter waits for its benefits", () => {
    expect(planSaleStage("pro")).toBe("everyone");
    expect(planSaleStage("starter")).toBe("testers");
  });
  test("a plan stored under the old Plus name still counts as Starter", () => {
    expect(planById("plus")?.id).toBe("starter");
  });
});

describe("P2P offers need Seeds Pro", () => {
  test("only a Pro member can post or show offers", () => {
    expect(canListP2p({ plan: "pro", paid_until: at(3) }, now)).toBe(true);
    expect(canListP2p({ plan: "starter", paid_until: at(3) }, now)).toBe(false);
    expect(canListP2p({ plan: "plus", paid_until: at(3) }, now)).toBe(false);
    expect(canListP2p(null, now)).toBe(false);
  });
  test("offers stay up through the grace days, then hide", () => {
    expect(canListP2p({ plan: "pro", paid_until: at(-2) }, now)).toBe(true);
    expect(canListP2p({ plan: "pro", paid_until: at(-GRACE_DAYS) }, now)).toBe(false);
  });
});

describe("access", () => {
  test("paid up, three days of grace, then paused", () => {
    expect(planState({ plan: "starter", paid_until: at(1) }, now)).toBe("active");
    expect(planState({ plan: "starter", paid_until: at(-1) }, now)).toBe("grace");
    expect(planState({ plan: "starter", paid_until: at(-GRACE_DAYS) }, now)).toBe("ended");
    expect(planState(null, now)).toBe("none");
    expect(planState({ plan: "gold", paid_until: at(5) }, now)).toBe("none");
  });
  test("features stay on through grace and stop after it", () => {
    expect(activePlan({ plan: "pro", paid_until: at(-2) }, now)?.id).toBe("pro");
    expect(activePlan({ plan: "pro", paid_until: at(-4) }, now)).toBeNull();
  });
  test("Pro covers Starter features; Starter does not cover Pro", () => {
    expect(hasPlan({ plan: "pro", paid_until: at(3) }, "starter", now)).toBe(true);
    expect(hasPlan({ plan: "starter", paid_until: at(3) }, "pro", now)).toBe(false);
    expect(hasPlan(null, "starter", now)).toBe(false);
  });
});

describe("buying", () => {
  test("a paid-up Pro member can't drop to Starter early", () => {
    expect(purchaseBlock({ plan: "pro", paid_until: at(10) }, "starter", now)).toContain("once it ends");
    expect(purchaseBlock({ plan: "pro", paid_until: at(-1) }, "starter", now)).toBeNull();
  });
  test("renewing extends, moving up upgrades, otherwise it starts", () => {
    expect(purchaseKind({ plan: "starter", paid_until: at(10) }, "starter", now)).toBe("extend");
    expect(purchaseKind({ plan: "starter", paid_until: at(10) }, "pro", now)).toBe("upgrade");
    expect(purchaseKind({ plan: "starter", paid_until: at(-1) }, "starter", now)).toBe("start");
    expect(purchaseKind(null, "pro", now)).toBe("start");
  });
});

describe("return-from-checkout payment rechecks", () => {
  test("only a valid checkout id from the return link can trigger a fresh provider check", () => {
    expect(returnedPlanCheckoutId(undefined)).toBeNull();
    expect(returnedPlanCheckoutId(null)).toBeNull();
    expect(returnedPlanCheckoutId("")).toBeNull();
    expect(returnedPlanCheckoutId("plan-123")).toBeNull();
    expect(returnedPlanCheckoutId(ID)).toBe(ID);
    expect(returnedPlanCheckoutId(ID.toUpperCase())).toBe(ID);
  });
});

describe("payment proof", () => {
  const row = { id: ID, amount_usd: 9, invoice_id: "inv_1" };
  const inv = { id: "inv_1", status: "confirmed", fiat_amount: 9, order_id: planOrderId(ID) };
  test("order ids round-trip and reject other shapes", () => {
    expect(planRowFromOrderId(planOrderId(ID))).toBe(ID);
    expect(planRowFromOrderId(`listing-${ID}`)).toBeNull();
    expect(planRowFromOrderId("plan-123")).toBeNull();
  });
  test("paid only when NectarPay confirms this checkout in full", () => {
    expect(planInvoicePaid(inv, row)).toBe(true);
    expect(planInvoicePaid({ ...inv, status: "overpaid", fiat_amount: 12 }, row)).toBe(true);
    expect(planInvoicePaid({ ...inv, status: "pending" }, row)).toBe(false);
    expect(planInvoicePaid({ ...inv, fiat_amount: 8.5 }, row)).toBe(false);
    expect(planInvoicePaid({ ...inv, id: "inv_2" }, row)).toBe(false);
    expect(planInvoicePaid({ ...inv, order_id: planOrderId("1b0e3a52-1111-4222-8333-444455556666") }, row)).toBe(false);
    expect(planInvoicePaid(inv, { ...row, invoice_id: null })).toBe(false);
  });
});

describe("reminders", () => {
  test("five days before, one day before, on the day, then paused", () => {
    expect(reminderStage(at(6), now)).toBe(0);
    expect(reminderStage(at(5), now)).toBe(1);
    expect(reminderStage(at(1), now)).toBe(2);
    expect(reminderStage(at(0), now)).toBe(3);
    expect(reminderStage(at(-GRACE_DAYS), now)).toBe(4);
  });
  test("each stage is due once, and long-paused plans stay quiet", () => {
    expect(reminderDue({ paid_until: at(4), reminder_stage: 0 }, now)).toBe(1);
    expect(reminderDue({ paid_until: at(4), reminder_stage: 1 }, now)).toBe(0);
    expect(reminderDue({ paid_until: at(-1), reminder_stage: 1 }, now)).toBe(3);
    expect(reminderDue({ paid_until: at(-30), reminder_stage: 0 }, now)).toBe(0);
  });
});

describe("top-up links", () => {
  test("a pack opens the marketplace on TSD with the dollars filled in", () => {
    expect(topupSearch(100)).toEqual({ asset: "TSD", spend: 100 });
  });
  test("spend accepts whole dollars only", () => {
    expect(parseSpend("250")).toBe(250);
    expect(parseSpend(50)).toBe(50);
    expect(parseSpend("0")).toBeUndefined();
    expect(parseSpend("12.5")).toBeUndefined();
    expect(parseSpend("1e9")).toBeUndefined();
    expect(parseSpend("9999999")).toBeUndefined();
  });
});
