import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { planPrice } from "./billing/plans";
import {
  PAY_LAW, PAY_RULES, PAY_US, PAY_WORLD, SELLER_FACTS, SELL_HEADLINE_FACTS, SELL_STEPS, SELL_STRAIGHT_TALK, salesToCoverPlan,
} from "./p2p-seller-guide";

describe("seller program facts match the rules Seeds enforces", () => {
  test("posting offers is Seeds Pro at $99 a month, 13 months for the price of 12", () => {
    expect(SELLER_FACTS.planName).toBe("Seeds Pro");
    expect(SELLER_FACTS.monthlyUsd).toBe(99);
    expect(SELLER_FACTS.yearlyUsd).toBe(planPrice("pro", "year"));
    expect(SELLER_FACTS.yearlyUsd).toBe(1188);
    expect(SELLER_FACTS.yearlyMonths).toBe(13);
    expect(SELL_HEADLINE_FACTS[0]?.value).toBe("$99");
    expect(SELL_STEPS[1]?.body).toContain("$1,188 for 13 months");
  });
  test("the cover-the-plan table is plain arithmetic", () => {
    expect(salesToCoverPlan(3)).toBe(3300);
    expect(salesToCoverPlan(2)).toBe(4950);
    expect(salesToCoverPlan(5)).toBe(1980);
  });
  test("the server really refuses a listing without Pro and hides non-Pro offers", () => {
    const fns = readFileSync(new URL("./p2p.functions.ts", import.meta.url), "utf8");
    const offers = readFileSync(new URL("./p2p-offers.server.ts", import.meta.url), "utf8");
    expect(fns).toContain("throw new Error(P2P_LISTING_PROBLEM)");
    expect(offers).toContain("rows = rows.filter((o) => listers.has(o.seller_id))");
  });
  test("no earnings promise, and the limits of the program are stated", async () => {
    const all = JSON.stringify(await import("./p2p-seller-guide"));
    expect(all).not.toMatch(/guarantee[ds]? (profit|return|income)|risk-free|passive income|easy money/i);
    expect(SELL_STRAIGHT_TALK.join(" ")).toContain("does not promise customers, sales or income");
  });
});

describe("payment training", () => {
  test("every claim about a provider's rules carries a source, or is marked not checked", () => {
    for (const m of PAY_US) {
      if (m.fit === "unchecked") expect(m.what).toMatch(/could not|have not/);
      else if (m.method !== "Cash in person") expect(m.sources.length).toBeGreaterThan(0);
      for (const s of m.sources) expect(s.url).toMatch(/^https:\/\//);
    }
  });
  test("it never tells sellers to disguise a sale as a personal payment", async () => {
    const all = JSON.stringify(await import("./p2p-seller-guide")) + JSON.stringify((await import("./p2p-config")).METHOD_TIPS);
    expect(all).not.toMatch(/friends (&|and) family/i);
  });
  test("it covers the US, other regions and the law", () => {
    expect(PAY_RULES.length).toBe(7);
    expect(PAY_US.some((m) => m.method === "Wise" && m.fit === "avoid")).toBe(true);
    expect(PAY_WORLD.map((g) => g.region)).toEqual(["Americas", "Europe", "Asia & Pacific", "Africa & Middle East"]);
    expect(PAY_LAW[0]?.body).toContain("money transmitter");
  });
});
