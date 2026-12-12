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
  test("vanished payment → review, never ask", () => {
    expect(diagnoseTrade([leg({ sent: true, confirmed: true }), leg({ leg: "txc" })], [{ event: "payment_vanished", detail: null }]).action).toEqual({ kind: "review" });
  });
});
