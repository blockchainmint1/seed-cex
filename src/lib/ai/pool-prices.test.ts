import { describe, expect, test } from "bun:test";
import { poolAddressOf, poolDayRows } from "./pool-prices";
import { pickerCoins } from "./catalog";

describe("pool prices", () => {
  test("only valid pool ids", () => {
    expect(poolAddressOf("POOL:eth:0xF364A7EA901569B4eA3d0e5bFE2cCDDFB1063142")).toBe("0xF364A7EA901569B4eA3d0e5bFE2cCDDFB1063142");
    expect(poolAddressOf("BTC")).toBeNull();
    expect(poolAddressOf("POOL:eth:0x12")).toBeNull();
  });
  test("quiet days carry the last close through yesterday", () => {
    const now = Date.parse("2026-12-05T02:00:00Z");
    const rows = poolDayRows("zcu", [[Date.parse("2026-12-01T00:00:00Z") / 1000, 1, 1, 1, 2, 5], [Date.parse("2026-12-03T00:00:00Z") / 1000, 1, 1, 1, 3, 5]], now);
    expect(rows.map((r) => [r.day, r.close, r.volume])).toEqual([["2026-12-01", 2, 5], ["2026-12-02", 2, 0], ["2026-12-03", 3, 5], ["2026-12-04", 3, 0]]);
  });
  test("drops today's open candle and bad rows", () => {
    const now = Date.parse("2026-12-05T02:00:00Z");
    const rows = poolDayRows("isk", [[Date.parse("2026-12-05T00:00:00Z") / 1000, 1, 1, 1, 1, 1], [Date.parse("2026-12-04T00:00:00Z") / 1000, 1, 2, 0.5, 1.5, 9], [0, 1, 1, 1, 0, 1]], now);
    expect(rows.map((r) => [r.day, r.close])).toEqual([["2026-12-04", 1.5]]);
  });
});
describe("picker", () => {
  const coins = [{ id: "bitcoin" }, { id: "hex" }, { id: "texitcoin" }];
  test("retired coins hidden for new picks", () => expect(pickerCoins(coins, []).map((c) => c.id)).toEqual(["bitcoin", "texitcoin"]));
  test("kept when the plan already holds it", () => expect(pickerCoins(coins, ["hex"]).map((c) => c.id)).toEqual(["bitcoin", "hex", "texitcoin"]));
});
