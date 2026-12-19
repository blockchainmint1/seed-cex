import { describe, expect, test } from "bun:test";
import { mergeMyOrders, RECENT_ORDER_LIMIT } from "./my-orders";

const order = (id: string, day: number, status = "filled") => ({ id, status, created_at: `2026-12-${String(day).padStart(2, "0")}T00:00:00Z` });

describe("my orders list (QA-0139)", () => {
  test("an old resting order is kept even when 100 newer orders exist", () => {
    const recent = Array.from({ length: RECENT_ORDER_LIMIT }, (_, i) => order(`n${i}`, 18));
    const old = order("old", 17, "open");
    const merged = mergeMyOrders([old], recent);
    expect(merged).toHaveLength(RECENT_ORDER_LIMIT + 1);
    expect(merged.find((o) => o.id === "old")?.status).toBe("open");
  });

  test("an order in both reads is listed once, with the resting read's row", () => {
    const merged = mergeMyOrders([order("a", 18, "partial")], [order("a", 18, "open"), order("b", 19)]);
    expect(merged.map((o) => o.id)).toEqual(["b", "a"]);
    expect(merged[1]?.status).toBe("partial");
  });

  test("newest first", () => {
    expect(mergeMyOrders([order("x", 1, "open")], [order("y", 3), order("z", 2)]).map((o) => o.id)).toEqual(["y", "z", "x"]);
  });
});
