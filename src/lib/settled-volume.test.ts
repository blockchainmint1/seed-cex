import { describe, expect, test } from "bun:test";
import { settledDollarVolume } from "./market-stats";

const now = Date.parse("2026-12-04T02:00:00Z");
const at = (h: number) => new Date(now - h * 3_600_000).toISOString();

describe("settledDollarVolume", () => {
  test("counts dollar value of settled trades only, last 24h only", () => {
    expect(
      settledDollarVolume(
        [
          { amount: 1000, price: 0.08, status: "settled", createdAt: at(1) },
          { amount: 1000, price: 0.08, status: "disputed", createdAt: at(1) },
          { amount: 500, price: 0.1, status: "settled", createdAt: at(30) },
          { amount: 10, price: 2, status: "settled", createdAt: at(23) },
        ],
        now,
      ),
    ).toBeCloseTo(100);
  });
});
