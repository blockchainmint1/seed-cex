import { describe, expect, test } from "bun:test";
import { CHANGE_THINGS, noticeProblem, securityNotice, withdrawalNotice, type WithdrawalEvent } from "./notices";
import { TEMPLATES, TEMPLATE_NAMES } from "./registry";

const d = { amount: "19", symbol: "TSD", to: "Tsample1", url: "https://seeds.honest.money/account/balances/withdraw", network: "TEXITcoin · Omni #39" };
const events: WithdrawalEvent[] = ["asked", "approved", "cancelled", "sent", "checking", "not_sent"];

describe("account emails say what happened", () => {
  test("a sent withdrawal is never worded as a settings change", () => {
    const n = withdrawalNotice("sent", { ...d, txid: "abc123" });
    expect(n.headline).toBe("Your withdrawal was sent");
    expect(TEMPLATES["account-notice"].subject({ ...n, name: "Alex", at: "2026-12-25T19:40:00Z", timezone: "UTC" })).toBe("Your withdrawal was sent");
    expect(n.rows).toContainEqual(["Transaction", "abc123"]);
    // A sent withdrawal can't be cancelled, so the warning must not tell them to cancel it.
    expect(n.ifNotYou).not.toContain("cancel");
  });

  test("every withdrawal step passes the wording rules", () => {
    for (const e of events) expect(noticeProblem(withdrawalNotice(e, d))).toBeNull();
  });

  test("only the sent step says coins moved", () => {
    for (const e of events.filter((x) => x !== "sent")) {
      const n = withdrawalNotice(e, d);
      expect(`${n.headline}. ${n.intro}`).not.toMatch(/Seeds sent|withdrawal was sent/);
    }
    expect(withdrawalNotice("asked", d).intro).toContain("Nothing has been sent");
    expect(withdrawalNotice("not_sent", { ...d, reason: "Fee too high" }).rows).toContainEqual(["Why", "Fee too high"]);
  });

  test("a withdrawal with a wait says so, and one without doesn't promise a wait", () => {
    expect(withdrawalNotice("asked", { ...d, holdHours: 24 }).closing).toContain("waits 24 hours");
    expect(withdrawalNotice("asked", { ...d, holdHours: 0 }).closing).toContain("a few minutes after you approve");
  });

  test("label-style and settings-style headlines are refused", () => {
    expect(noticeProblem(securityNotice("Withdrawal sent", "x"))).toContain("sentence");
    expect(noticeProblem(securityNotice("You changed your Withdrawal sent", "x"))).toContain("not a settings change");
    expect(noticeProblem(securityNotice("Your Seeds PIN is locked.", "x"))).toContain("full stop");
    expect(noticeProblem(securityNotice("Your Seeds PIN is locked", "It was entered wrong 5 times."))).toBeNull();
  });

  test("everything that follows 'You changed your' is a settings noun, not an event", () => {
    for (const t of CHANGE_THINGS) expect(t).not.toMatch(/\b(sent|cancelled|locked|removed|requested|expired|rejected|ended|moved|problem|request|approved|check|confirmation)\b/i);
  });
});

describe("every template can be listed for admins", () => {
  test("each has a label, a plain sentence on when it is sent, and a sample that gives a subject", () => {
    for (const name of TEMPLATE_NAMES) {
      const t = TEMPLATES[name] as { label: string; sentWhen: string; subject: (p: unknown) => string; sample: unknown };
      expect(t.label.length).toBeGreaterThan(3);
      expect(t.sentWhen).toMatch(/\.$/);
      expect(t.subject(t.sample).length).toBeGreaterThan(5);
    }
  });

  test("no sample subject reads 'You changed your' followed by an event", () => {
    for (const name of TEMPLATE_NAMES) {
      const t = TEMPLATES[name] as { subject: (p: unknown) => string; sample: unknown };
      expect(t.subject(t.sample)).not.toMatch(/You changed your .*\b(sent|cancelled|locked|removed)\b/i);
    }
  });
});
