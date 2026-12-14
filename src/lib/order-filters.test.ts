import { describe, expect, test } from "bun:test";
import { belowPublishedMinimum, filtersForQuote, makerFillOutcome, orderEntryProblem, quantityProblem } from "./order-filters";

const f = filtersForQuote("TSD");

describe("published order and fill minimums (QA-0113)", () => {
  test("a new order below either published minimum is refused", () => {
    expect(quantityProblem(f, 0.00005)).toContain("LOT_SIZE");
    expect(orderEntryProblem(f, 0.06, 1)).toContain("MIN_NOTIONAL");
    expect(orderEntryProblem(f, 0.06, 20)).toBeNull();
  });

  test("the reported crumb can neither fill nor rest", () => {
    expect(belowPublishedMinimum(f, 0.06, 0.00005452)).toBe(true);
    expect(belowPublishedMinimum(f, 0.06, 16.67)).toBe(false);
  });

  test("a valid large order may still leave a below-minimum remainder to cancel", () => {
    expect(orderEntryProblem(f, 0.06, 4796.93)).toBeNull();
    expect(belowPublishedMinimum(f, 0.06, 0.92994548)).toBe(true);
  });

  test("the maker's own below-minimum tail is cancelled after a valid fill", () => {
    const crumb = makerFillOutcome(f, 1, 15.00005, 15);
    expect(crumb.status).toBe("cancelled");
    expect(crumb.remainder).toBeCloseTo(0.00005, 8);
    expect(crumb.belowMinimum).toBe(true);
    expect(makerFillOutcome(f, 1, 15, 15).status).toBe("filled");
    expect(makerFillOutcome(f, 1, 20, 15).status).toBe("partial");
  });
});
