import { describe, expect, test } from "bun:test";
import { CALLED_OFF_FILTER, DEFAULT_SORT, LINK_ADDRESS_RETRY_MS, addressSearchTerm, countsAsTraded, defaultDir, isSortKey, MAX_TSD_READS, pageInfo, pageOf, pageSize, tsdReadIds, sortPageByTsd } from "./admin-accounts";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("TSD is read only for the rows on screen", () => {
  test("never more than 100 balances per request", () => {
    expect(MAX_TSD_READS).toBe(100);
    expect(tsdReadIds(Array.from({ length: 500 }, (_, i) => id(i))).length).toBe(100);
  });
  test("bad and repeated ids are dropped", () => expect(tsdReadIds([id(1), id(1), "rob", 7, null])).toEqual([id(1)]));
  test("not a list reads nothing", () => expect(tsdReadIds("everyone")).toEqual([]));
});

describe("address search", () => {
  test("a pasted TXC address is looked up in lowercase", () => expect(addressSearchTerm(" TtXXgohUXU4bibYm4NPMsoezXx8zJGPirU ")).toBe("ttxxgohuxu4bibym4npmsoezxx8zjgpiru"));
  test("an EVM address works too", () => expect(addressSearchTerm("0xAbC123def")).toBe("0xabc123def"));
  test("under 6 characters only searches names and ids", () => expect(addressSearchTerm("rob")).toBeNull());
  test("spaces or symbols are never an address", () => {
    expect(addressSearchTerm("rob keating")).toBeNull();
    expect(addressSearchTerm("abc%def")).toBeNull();
  });
});

describe("sorting and pages", () => {
  test("TSD sorts loaded balances numerically in both directions, unknowns last", () => {
    const rows = ["small", "large", "zero", "unknown", "unlinked"].map((userId) => ({ userId, linked: userId !== "unlinked" }));
    const balances = { small: 9, large: 390, zero: 0, unknown: null, unlinked: 999 };
    expect(sortPageByTsd(rows, balances, "desc").map((r) => r.userId)).toEqual(["large", "small", "zero", "unknown", "unlinked"]);
    expect(sortPageByTsd(rows, balances, "asc").map((r) => r.userId)).toEqual(["zero", "small", "large", "unknown", "unlinked"]);
    expect(rows[0]?.userId).toBe("small");
    expect(sortPageByTsd(rows, undefined, "desc")).toEqual(rows);
  });
  test("TSD is not a whole-list sort (balances are read per page)", () => expect(isSortKey("tsd")).toBe(false));
  test("value sorts are allowed", () => expect(isSortKey("tradedQuoteValue")).toBe(true));
  test("names start A to Z, numbers biggest first", () => {
    expect(defaultDir("displayName")).toBe("asc");
    expect(defaultDir("trades")).toBe("desc");
  });
  test("rows per page is 25, 50 or 100", () => {
    expect(pageSize(50)).toBe(50);
    expect(pageSize(5000)).toBe(25);
  });
  test("69 accounts at 25 a page: page 3 shows 51–69", () => expect(pageInfo(69, 50, 25, 19)).toEqual({ page: 2, pages: 3, from: 51, to: 69 }));
  test("no rows still reads as page 1 of 1", () => expect(pageInfo(0, 0, 25, 0)).toEqual({ page: 0, pages: 1, from: 0, to: 0 }));
});

describe("client-side paging (smaller admin tables)", () => {
  const rows = Array.from({ length: 69 }, (_, i) => i);
  test("a page past the end snaps back to the last page", () => expect(pageOf(rows, 9, 25).page).toBe(2));
  test("no rows still reads as page 1 of 1", () => expect(pageOf([], 3, 25)).toMatchObject({ page: 0, pages: 1, from: 0, to: 0 }));
});

describe("reviewer notes (Nov 23 2026)", () => {
  test("the page opens on join date, newest first", () => expect(DEFAULT_SORT).toEqual({ key: "createdAt", dir: "desc" }));
  test("timed-out and refunded matches never count as traded", () => {
    expect(countsAsTraded("timed_out")).toBe(false);
    expect(countsAsTraded("refunded")).toBe(false);
  });
  test("settled and still-settling trades do count", () => {
    expect(countsAsTraded("settled")).toBe(true);
    expect(countsAsTraded("matched")).toBe(true);
    expect(countsAsTraded("disputed")).toBe(true);
  });
  test("the database filter is the same list", () => expect(CALLED_OFF_FILTER).toBe("(timed_out,refunded)"));
  test("a damaged link is retried once a day", () => expect(LINK_ADDRESS_RETRY_MS).toBe(86_400_000));
});
