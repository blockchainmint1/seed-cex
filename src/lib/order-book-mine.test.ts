import { describe, expect, test } from "bun:test";
import {
  missingLevels,
  ownBookMarkers,
  priceKey,
  rowsNeeded,
  type OwnOrderLike,
} from "./order-book-mine";

const order = (over: Partial<OwnOrderLike> = {}): OwnOrderLike => ({
  pair: "TSD_TXC",
  side: "buy",
  price: "0.5",
  order_type: "limit",
  status: "open",
  ...over,
});

describe("priceKey", () => {
  test("a database string price and the book's number price agree", () => {
    expect(priceKey("0.50000000")).toBe(priceKey(0.5));
    expect(priceKey("1.23456789")).toBe(priceKey(1.23456789));
    expect(priceKey("not a price")).toBe("");
  });
});

describe("ownBookMarkers", () => {
  test("splits my resting orders onto the right side of the book", () => {
    const m = ownBookMarkers(
      [
        order({ side: "buy", price: "0.50" }),
        order({ side: "sell", price: "0.52" }),
        order({ side: "buy", price: "0.50" }),
      ],
      "TSD_TXC",
    );
    expect(m.buy.size).toBe(1);
    expect(m.sell.size).toBe(1);
    expect(m.buy.has(priceKey(0.5))).toBe(true);
    expect(m.sell.has(priceKey(0.52))).toBe(true);
    // two orders at the same price still count twice
    expect(m.resting).toBe(3);
    expect(m.market).toBe(0);
  });

  test("ignores other markets, filled and cancelled orders", () => {
    const m = ownBookMarkers(
      [
        order({ pair: "ISK_TSD" }),
        order({ status: "filled" }),
        order({ status: "cancelled" }),
        order({ status: "open" }),
      ],
      "TSD_TXC",
    );
    expect(m.resting).toBe(1);
    expect(m.buy.size).toBe(1);
    expect(m.sell.size).toBe(0);
  });

  test("market orders are counted but never marked as a book row", () => {
    const m = ownBookMarkers([order({ order_type: "market", price: "0.51" })], "TSD_TXC");
    expect(m.market).toBe(1);
    expect(m.resting).toBe(0);
    expect(m.buy.size).toBe(0);
    expect(m.sell.size).toBe(0);
  });

  test("a broken price is skipped instead of lighting up the wrong row", () => {
    const m = ownBookMarkers([order({ price: "banana" })], "TSD_TXC");
    expect(m.buy.size).toBe(0);
    expect(m.resting).toBe(0);
  });
});

describe("rowsNeeded", () => {
  const levels = [0.52, 0.51, 0.5, 0.49].map((price) => ({ price }));

  test("reaches the deepest row that is mine", () => {
    expect(rowsNeeded(levels, new Set([priceKey(0.5)]))).toBe(3);
    expect(rowsNeeded(levels, new Set([priceKey(0.52), priceKey(0.49)]))).toBe(4);
  });

  test("nothing needed when none of my prices are here", () => {
    expect(rowsNeeded(levels, new Set([priceKey(0.1)]))).toBe(0);
    expect(rowsNeeded(levels, new Set())).toBe(0);
  });
});

describe("missingLevels", () => {
  const levels = [{ price: 0.5 }, { price: 0.49 }];

  test("counts my prices the book is not showing", () => {
    expect(missingLevels(levels, new Set([priceKey(0.5), priceKey(0.49)]))).toBe(0);
    expect(missingLevels(levels, new Set([priceKey(0.5), priceKey(0.44)]))).toBe(1);
    expect(missingLevels(levels, new Set())).toBe(0);
  });
});
