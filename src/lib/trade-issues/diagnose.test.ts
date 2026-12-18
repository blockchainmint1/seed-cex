import { describe, expect, test } from "bun:test";
import { causeFromError, diagnoseTrade, type CaseLeg } from "./diagnose";

const leg = (p: Partial<CaseLeg>): CaseLeg => ({ leg: "tsd", symbol: "TSD", amount: 1, payer: "a", receiver: "b", sent: false, confirmed: false, error: null, ...p });

describe("causeFromError", () => {
  test("busy pocket", () => {
    expect(causeFromError("This leg is already being sent")).toBe("pocket_busy");
    expect(causeFromError("Another send from your pocket is going out right now. Nothing was sent yet; retrying.")).toBe("pocket_busy");
  });
  test("approval ended", () => expect(causeFromError("This send hasn't been approved in Telegram (or the approval ended). Nothing was sent.")).toBe("approval_ended"));
  test("no fee left (trade cd56394b)", () => expect(causeFromError("Insufficient balance on the authorized branch: need 1000.00002260 ISK, have 1000.00000000 ISK")).toBe("fee_short"));
});

describe("diagnoseTrade", () => {
  test("one side paid + confirmed, other owed → ask that payer to finish", () => {
    const c = diagnoseTrade([
      leg({ leg: "tsd", payer: "thomas", receiver: "mati", amount: 81, sent: true, confirmed: true }),
      leg({ leg: "zcu", symbol: "ZCU", payer: "mati", receiver: "thomas", amount: 1000, error: "This leg is already being sent" }),
    ], []);
    expect(c.action).toEqual({ kind: "ask_to_finish", leg: "zcu" });
    expect(c.cause).toBe("pocket_busy");
  });
  test("nothing sent → call off", () => {
    expect(diagnoseTrade([leg({}), leg({ leg: "zcu" })], [{ event: "settlement_stuck", detail: { why: "nothing_sent" } }]).action).toEqual({ kind: "call_off" });
  });
  test("QA-0114: a stopped or policy-rejected payment needs review, not 'finishes on its own'", () => {
    for (const event of ["settlement_stuck", "payment_needs_review"]) {
      const result = diagnoseTrade([leg({ sent: true }), leg({ leg: "txc" })], [{ event, detail: null }]);
      expect(result.action).toEqual({ kind: "review" });
      expect(result.nextStep).toContain("not proof of network delivery");
      expect(result.nextStep).not.toContain("finishes on its own");
    }
  });
  test("first payment still clearing → wait, never ask yet", () => {
    expect(diagnoseTrade([leg({ sent: true }), leg({ leg: "txc" })], []).action).toEqual({ kind: "wait" });
  });
  test("QA-0123: a slow first payment can finish after it later confirms", () => {
    const events = [{ event: "settlement_stuck", detail: { leg: "zcu" } }];
    const paid = leg({ leg: "zcu", symbol: "ZCU", sent: true, confirmed: true });
    const owed = leg({ leg: "tsd", payer: "Boo", amount: 24 });
    expect(diagnoseTrade([paid, owed], events).action).toEqual({ kind: "ask_to_finish", leg: "tsd" });
    expect(diagnoseTrade([{ ...paid, confirmed: false }, owed], events).action).toEqual({ kind: "wait" });
    expect(diagnoseTrade([paid, owed], [{ event: "settlement_stuck", detail: { leg: "tsd" } }]).action).toEqual({ kind: "review" });
    expect(diagnoseTrade([paid, owed], [{ event: "settlement_stuck", detail: { leg: "other" } }]).action).toEqual({ kind: "review" });
  });
  test("vanished payment → review, never ask", () => {
    expect(diagnoseTrade([leg({ sent: true, confirmed: true }), leg({ leg: "txc" })], [{ event: "payment_vanished", detail: null }]).action).toEqual({ kind: "review" });
  });
  test("hard review evidence wins over newer errors in either event order", () => {
    const legs = [leg({ leg: "zcu", sent: true, confirmed: true }), leg({ leg: "tsd" })];
    const slow = { event: "settlement_stuck", detail: { leg: "zcu", error: "fetch failed" } };
    const vanished = { event: "payment_vanished", detail: null };
    expect(diagnoseTrade(legs, [slow, vanished]).action).toEqual({ kind: "review" });
    expect(diagnoseTrade(legs, [vanished, slow]).action).toEqual({ kind: "review" });
  });
  test("payment review evidence blocks call-off even without a transaction reference", () => {
    expect(diagnoseTrade([leg({}), leg({ leg: "txc" })], [{ event: "payment_needs_review", detail: null }]).action).toEqual({ kind: "review" });
  });
});

test("coins promised to another payment get their own cause (trade d9b98833)", async () => {
  const { causeFromError, CAUSES } = await import("./diagnose");
  expect(causeFromError("Some ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48 coins are already committed to another payment. Nothing was sent.")).toBe("coins_promised");
  expect(CAUSES.coins_promised.label).toBe("Coins belonged to another payment");
});

test("audit SI1 follow-up: after a dead payment is archived, the owing side can be asked to finish; newer evidence still wins", () => {
  const legs = [leg({ leg: "usdc", symbol: "USDC", sent: true, confirmed: true }), leg({ leg: "tsd" })];
  const before = [{ event: "payment_vanished", detail: { leg: "tsd" } }, { event: "payment_resent", detail: { error: "bad-txns-inputs-missingorspent" } }];
  expect(diagnoseTrade(legs, before).action).toEqual({ kind: "review" });
  expect(diagnoseTrade(legs, [{ event: "dead_payment_replaced", detail: { leg: "tsd" } }, ...before]).action).toEqual({ kind: "ask_to_finish", leg: "tsd" });
  expect(diagnoseTrade(legs, [{ event: "payment_vanished", detail: { leg: "tsd" } }, { event: "dead_payment_replaced", detail: { leg: "tsd" } }, ...before]).action).toEqual({ kind: "review" });
});
