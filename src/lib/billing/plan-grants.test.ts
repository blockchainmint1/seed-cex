import { describe, expect, test } from "bun:test";
import { grantProblem, grantUntil, isFreePlan } from "./plan-grants";
import { canListP2p } from "./plans";

const NOW = Date.parse("2026-12-17T12:00:00Z");
const iso = (s: string) => new Date(s).toISOString();

describe("free plans given by the team", () => {
  test("a gift runs whole calendar months, 13 for a year", () => {
    expect(grantUntil(1, NOW)).toBe(iso("2027-01-17T12:00:00Z"));
    expect(grantUntil(13, NOW)).toBe(iso("2028-01-17T12:00:00Z"));
    expect(grantUntil(1, Date.parse("2027-01-31T00:00:00Z"))).toBe(iso("2027-02-28T00:00:00Z"));
  });

  test("a member on Free can be given Pro, and can then post P2P offers", () => {
    const until = grantUntil(1, NOW);
    expect(grantProblem(null, "pro", until, NOW)).toBeNull();
    expect(canListP2p({ plan: "pro", paid_until: until }, NOW)).toBe(true);
  });

  test("a gift never takes away what a member already has", () => {
    const pro = { plan: "pro", paid_until: iso("2027-06-01T00:00:00Z") };
    expect(grantProblem(pro, "starter", grantUntil(13, NOW), NOW)).toBe("higher_plan");
    expect(grantProblem(pro, "pro", grantUntil(1, NOW), NOW)).toBe("already_longer");
    expect(grantProblem(pro, "pro", grantUntil(13, NOW), NOW)).toBeNull();
    const starter = { plan: "starter", paid_until: iso("2027-06-01T00:00:00Z") };
    expect(grantProblem(starter, "pro", grantUntil(1, NOW), NOW)).toBe("would_cut_short");
    expect(grantProblem(starter, "pro", grantUntil(13, NOW), NOW)).toBeNull();
  });

  test("an ended plan does not block a gift", () => {
    expect(grantProblem({ plan: "pro", paid_until: iso("2026-12-01T00:00:00Z") }, "starter", grantUntil(1, NOW), NOW)).toBeNull();
  });

  test("the end date must be in the future and within 13 months; only Starter or Pro", () => {
    expect(grantProblem(null, "pro", grantUntil(13, NOW), NOW)).toBeNull();
    expect(grantProblem(null, "pro", new Date(Date.parse(grantUntil(13, NOW)) + 1).toISOString(), NOW)).toBe("bad_date");
    expect(grantProblem(null, "pro", grantUntil(14, NOW), NOW)).toBe("bad_date");
    expect(grantProblem(null, "pro", iso("2026-12-17T11:00:00Z"), NOW)).toBe("bad_date");
    expect(grantProblem(null, "pro", iso("2037-01-01T00:00:00Z"), NOW)).toBe("bad_date");
    expect(grantProblem(null, "pro", "nonsense", NOW)).toBe("bad_date");
    expect(grantProblem(null, "gold", grantUntil(1, NOW), NOW)).toBe("bad_plan");
  });

  test("the maximum clamps to the final day of the month", () => {
    const jan31 = Date.parse("2027-01-31T12:00:00Z");
    expect(grantProblem(null, "pro", "2028-02-29T12:00:00Z", jan31)).toBeNull();
    expect(grantProblem(null, "pro", "2028-02-29T12:00:00.001Z", jan31)).toBe("bad_date");
  });

  test("a plan counts as free only while it is exactly the gift", () => {
    const until = grantUntil(1, NOW);
    const gift = { action: "grant", plan: "pro", paid_until: until };
    expect(isFreePlan({ plan: "pro", paid_until: until }, gift, NOW)).toBe(true);
    // a payment moved the end date: no longer the team's to end
    expect(isFreePlan({ plan: "pro", paid_until: grantUntil(2, NOW) }, gift, NOW)).toBe(false);
    expect(isFreePlan({ plan: "pro", paid_until: until }, { ...gift, action: "end" }, NOW)).toBe(false);
    expect(isFreePlan({ plan: "pro", paid_until: until }, null, NOW)).toBe(false);
    expect(isFreePlan({ plan: "pro", paid_until: until }, gift, Date.parse(until) + 1)).toBe(false);
  });
});
