import { describe, expect, test } from "bun:test";
import { PAIRS } from "./chains";
import { PAIRS as ALL_PAIRS, retiredMarketProblem } from "./chains";
import { cmcBook, cmcFigures, cmcFrozen, cmcTradeId, cmcTradeWindow, contractOf, parseBookQuery, parseTradesLimit, ucidOf } from "./cmc-spec";
import { pathStatesForFile } from "@/lib/paths/use-states.test";
pathStatesForFile("open");

describe("coin numbers", () => {
  test("listed coins carry CoinMarketCap's number; unlisted or wrapped coins carry none", () => {
    expect(ucidOf("TXC")).toBe(32744);
    expect(ucidOf("USDC")).toBe(3408);
    expect(ucidOf("PYUSD")).toBe(27772);
    for (const s of ["TSD", "ISK", "ZCU", "BTC", "ETH", "constructor", "nope"]) expect(ucidOf(s)).toBeUndefined();
  });
  test("every traded coin is either numbered or one of the known unlisted ones", () => {
    const known = new Set(["TSD", "ISK", "ZCU", "BTC", "ETH"]);
    for (const s of new Set(PAIRS.flatMap((p) => [p.base, p.quote]))) expect(ucidOf(s) !== undefined || known.has(s)).toBe(true);
  });
});

describe("trade ids", () => {
  const id = "66ee3b23-31c0-4ee2-bba8-ab61b9b8ae17";
  test("a whole number that is stable, safe and not the version digit", () => {
    const n = cmcTradeId(id);
    expect(Number.isSafeInteger(n) && n > 0).toBe(true);
    expect(cmcTradeId(id.toUpperCase())).toBe(n);
    expect(n).toBe(Number.parseInt("66ee3b2331c0" + "e", 16));
    expect(cmcTradeId("68054fb6-0b12-48ce-963a-5ddff3f9be50")).not.toBe(n);
  });
  test("refuses anything that is not a trade id", () => {
    expect(() => cmcTradeId("1797418302223")).toThrow();
  });
});

describe("order book", () => {
  const orders = [
    { side: "buy" as const, price: 1, remaining: 5 },
    { side: "buy" as const, price: 1, remaining: 2 },
    { side: "buy" as const, price: 0.9, remaining: 4 },
    { side: "buy" as const, price: 0.8, remaining: 0 },
    { side: "sell" as const, price: 1.2, remaining: 3 },
    { side: "sell" as const, price: 1.1, remaining: 1 },
  ];
  test("level 2 with no depth is the whole book, one row per price, best first", () => {
    expect(cmcBook(orders, 0, 2)).toEqual({ bids: [[1, 7], [0.9, 4]], asks: [[1.1, 1], [1.2, 3]] });
  });
  test("depth counts both sides together", () => {
    expect(cmcBook(orders, 2, 2)).toEqual({ bids: [[1, 7]], asks: [[1.1, 1]] });
    expect(cmcBook(orders, 100, 2).bids).toHaveLength(2);
  });
  test("level 1 is the best bid and ask; level 3 keeps each order separate", () => {
    expect(cmcBook(orders, 0, 1)).toEqual({ bids: [[1, 7]], asks: [[1.1, 1]] });
    expect(cmcBook(orders, 0, 3).bids).toEqual([[1, 5], [1, 2], [0.9, 4]]);
  });
  test("reads depth and level, refusing nonsense", () => {
    const q = (s: string) => parseBookQuery(new URLSearchParams(s));
    expect(q("")).toEqual({ ok: true, depth: 0, level: 2 });
    expect(q("depth=100&level=3")).toEqual({ ok: true, depth: 100, level: 3 });
    for (const bad of ["depth=-1", "depth=abc", "level=4", "level=0"]) expect(q(bad).ok).toBe(false);
  });
});

describe("trades", () => {
  const now = Date.UTC(2026, 11, 16, 12);
  const at = (hoursAgo: number) => ({ createdAt: new Date(now - hoursAgo * 3_600_000).toISOString() });
  test("a busy market returns every trade from the last 24 hours", () => {
    const tape = [...Array.from({ length: 300 }, (_, i) => at(i / 20)), ...Array.from({ length: 50 }, () => at(30))];
    expect(cmcTradeWindow(tape, null, now)).toHaveLength(300);
  });
  test("a quiet market still returns its newest 100", () => {
    const tape = [at(1), ...Array.from({ length: 150 }, () => at(48))];
    expect(cmcTradeWindow(tape, null, now)).toHaveLength(100);
  });
  test("an explicit limit is honoured and bounded", () => {
    expect(cmcTradeWindow([at(1), at(2), at(3)], 2, now)).toHaveLength(2);
    const q = (s: string) => parseTradesLimit(new URLSearchParams(s));
    expect(q("")).toEqual({ ok: true, limit: null });
    expect(q("limit=1000")).toEqual({ ok: true, limit: 1000 });
    for (const bad of ["limit=0", "limit=1001", "limit=x"]) expect(q(bad).ok).toBe(false);
  });
});

describe("market figures", () => {
  const row = { pair: "TSD_TXC", last_price: "0.068", prior_price: "0.064", first_price_24h: "0.07", high_24h: "0.07", low_24h: "0.068", base_volume: "2800", quote_volume: "194.3000000000000000", best_bid: "0.068", best_ask: "0.07998" };
  test("a traded market reports its numbers, change measured from the price before the window", () => {
    expect(cmcFigures(row)).toEqual({ last: 0.068, bid: 0.068, ask: 0.07998, baseVolume: 2800, quoteVolume: 194.3, changePct: 6.25, high: 0.07, low: 0.068 });
  });
  test("with no earlier price, change is measured from the day's first trade", () => {
    expect(cmcFigures({ ...row, prior_price: null }).changePct).toBeCloseTo(-2.85714286, 6);
  });
  test("a quiet or empty market reports zeros, never null", () => {
    const quiet = cmcFigures({ ...row, first_price_24h: null, high_24h: null, low_24h: null, base_volume: 0, quote_volume: 0 });
    expect(quiet).toMatchObject({ last: 0.068, baseVolume: 0, changePct: 0, high: 0, low: 0 });
    expect(Object.values(cmcFigures(undefined)).every((v) => v === 0)).toBe(true);
  });
});

describe("paused markets and token contracts", () => {
  const frozen = (label: string) => cmcFrozen(retiredMarketProblem(ALL_PAIRS.find((p) => p.label === label)!));
  test("a retired order book reports isFrozen 1; an open one (BTC / TSD since Dec 25 2026) reports 0", () => {
    expect(frozen("ETH / TSD")).toBe(1);
    expect(frozen("BTC / TSD")).toBe(0);
    expect(frozen("TXC / TSD")).toBe(0);
    expect(frozen("TSD / USDC")).toBe(0);
  });
  test("the two HEX coins carry their own network's contract link; coins on their own chain carry none", () => {
    expect(contractOf("HEX")?.url).toStartWith("https://etherscan.io/token/0x");
    expect(contractOf("pHEX")?.url).toStartWith("https://scan.pulsechain.com/token/0x");
    for (const s of ["TXC", "LTC", "USDC", "constructor"]) expect(contractOf(s)).toBeUndefined();
  });
});
