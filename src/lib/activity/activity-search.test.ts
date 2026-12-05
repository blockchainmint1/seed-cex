import { expect, test } from "bun:test";
import { activityPairMatches, activitySearch } from "./activity-search";
import { filterRows, type ActivityRow } from "./activity-rules";

test("a balance coin link selects its asset without requiring existing activity", () => {
  expect(activitySearch({ coin: " txc " })).toEqual({ coin: "TXC" });
  expect(activitySearch({ tab: "deposits", coin: "ZCU" })).toEqual({ tab: "deposits", coin: "ZCU" });
  expect(activitySearch({ coin: "", tab: "unknown" })).toEqual({});
  expect(activitySearch({ coin: "x".repeat(81) })).toEqual({});
});

test("open orders and trade history match either side of the selected asset, not partial symbols", () => {
  expect(activityPairMatches("TSD_TXC", "TXC")).toBe(true);
  expect(activityPairMatches("TSD_TXC", "TSD")).toBe(true);
  expect(activityPairMatches("TSD_TXC", "ETH")).toBe(false);
  expect(activityPairMatches("TSD_TXC", "TX")).toBe(false);
  expect(activityPairMatches("unknown", "TXC")).toBe(false);
  expect(activityPairMatches("TSD_TXC", "")).toBe(true);
});

test("asset activity includes sends and receipts and excludes unrelated rows", () => {
  const base: ActivityRow = { id: "", kind: "swap", at: "2026-12-04T00:00:00Z", title: "", detail: null, sent: null, got: null, status: "done", tone: "done", href: null, txUrl: null };
  const rows: ActivityRow[] = [
    { ...base, id: "sent", sent: { amount: 1, coin: "TXC" } },
    { ...base, id: "received", kind: "deposit", got: { amount: 2, coin: "TXC" } },
    { ...base, id: "other", got: { amount: 3, coin: "ISK" } },
  ];
  expect(filterRows(rows, activitySearch({ coin: "TXC" })).map((r) => r.id)).toEqual(["sent", "received"]);
  expect(filterRows(rows, activitySearch({ coin: "ETH" }))).toEqual([]);
});