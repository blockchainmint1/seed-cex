import { describe, expect, test } from "bun:test";
import { fakeClient, fakeDb, type Row } from "./testing/fake-data-api";

/**
 * SEEDS-004 / SEEDS-005: the real readers in market.server.ts, run against an in-memory data API
 * that returns at most 1,000 rows per request, like the live one. Each case runs in its own
 * process so the stand-in client never leaks into another test file.
 */
const run = (body: string) => Bun.spawnSync(["bun", "-e", `
  import { mock } from "bun:test";
  const { fakeDb, fakeClient } = await import("./src/lib/testing/fake-data-api.ts");
  const db = fakeDb({ trades: [], orders: [] }, 1000);
  mock.module("@supabase/supabase-js", () => ({ createClient: () => fakeClient(db) }));
  process.env.SUPABASE_URL = "http://localhost"; process.env.SUPABASE_PUBLISHABLE_KEY = "test";
  const market = await import("./src/lib/market.server.ts");
  const api = await import("./src/lib/api/v1.server.ts");
  const same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(what + ": got " + JSON.stringify(a) + ", wanted " + JSON.stringify(b)); };
  const NOW = Date.parse("2026-12-25T12:00:00.000Z");
  const pad = (i) => String(i).padStart(8, "0");
  const trade = (i, secondsAgo, price = 1, extra = {}) => ({ id: pad(i), pair: "TXC_TSD", price, amount: 1, status: "settled", first_sent_at: "x", settlement_model: null, created_at: new Date(NOW - secondsAgo * 1000).toISOString(), ...extra });
  const order = (i, side, price, extra = {}) => ({ id: pad(i), pair: "TXC_TSD", side, price, amount: 1, filled: 0, status: "open", created_at: new Date(NOW - i * 1000).toISOString(), ...extra });
  console.error = () => {};
  ${body}
`], { stdout: "pipe", stderr: "pipe" });
const ok = (r: ReturnType<typeof run>) => { expect(r.stderr.toString()).toBe(""); expect(r.exitCode).toBe(0); };

describe("24-hour numbers read by the real reader (SEEDS-004)", () => {
  test("501 one-unit trades, the oldest at 2 and the rest at 1", () => ok(run(`
    db.tables.trades = Array.from({ length: 501 }, (_, i) => trade((i * 37) % 501, i + 1, i === 500 ? 2 : 1));
    const s = await market.fetchDayStats("TXC_TSD", NOW);
    same([s.count, s.volume24h, s.quoteVolume24h, s.high24h, s.low24h, s.changePct, s.last], [501, 501, 502, 2, 1, -50, 1], "501 trades");
    same([s.openTime, s.closeTime], [NOW - 86400000, NOW], "window");
  `)));
  test("1,001 trades in the window and a newer trade written before the second page: the count stays 1,001", () => ok(run(`
    db.tables.trades = Array.from({ length: 1001 }, (_, i) => trade(i * 2 + 10, i + 1));
    // After the first page is served, a trade lands that is newer than the window's close time.
    db.beforeRead = (table, n) => { if (table === "trades" && n === 3) db.tables.trades.push(trade(1, -5), trade(999999, -6)); };
    const s = await market.fetchDayStats("TXC_TSD", NOW);
    same([s.count, s.volume24h, s.quoteVolume24h], [1001, 1001, 1001], "fixed window");
    if (db.reads.trades < 3) throw new Error("the window was not read past one page");
  `)));
  test("a trade written inside the window while reading is counted at most once", () => ok(run(`
    db.tables.trades = Array.from({ length: 1500 }, (_, i) => trade(i * 2 + 10, i + 1));
    db.beforeRead = (table, n) => { if (table === "trades" && n === 3) db.tables.trades.push(trade(5000, 2, 7), trade(3, 2, 9)); };
    const s = await market.fetchDayStats("TXC_TSD", NOW);
    // The late trade with a later key is read once; the one behind the key belongs to the next read. Never 1,502 and never a repeat.
    same([s.count, s.high24h], [1501, 7], "late rows");
  `)));
  test("the window's edges: a trade exactly 24 hours old counts, one a millisecond older is only the change reference", () => ok(run(`
    db.tables.trades = [trade(1, 10, 3), trade(2, 86400, 2), { ...trade(3, 86400, 4), created_at: new Date(NOW - 86400001).toISOString() }];
    const s = await market.fetchDayStats("TXC_TSD", NOW);
    same([s.count, s.last, s.changePct], [2, 3, -25], "edges");
  `)));
  test("trades that never printed (no first payment, called off, legacy Bitcoin book) are left out", () => ok(run(`
    db.tables.trades = [trade(1, 10), trade(2, 11, 5, { first_sent_at: null }), trade(3, 12, 5, { status: "timed_out" }), trade(4, 13, 5, { status: "refunded" }), trade(5, 14, 5, { pair: "ISK_TSD" })];
    const s = await market.fetchDayStats("TXC_TSD", NOW);
    same([s.count, s.high24h], [1, 1], "printed only");
  `)));
  test("a failed page is an error, not part of a day; the public ticker answers a retryable JSON 503", () => ok(run(`
    db.tables.trades = Array.from({ length: 1500 }, (_, i) => trade(i + 10, i + 1));
    db.failRead = (table, n) => table === "trades" && n === 3;
    let threw = false;
    try { await market.fetchDayStats("TXC_TSD", NOW); } catch (e) { threw = /unavailable/.test(e.message); }
    if (!threw) throw new Error("a failed page must fail the numbers");
    db.reads = {}; db.failRead = (table) => table === "trades";
    const res = await api.marketData(() => market.fetchDayStats("TXC_TSD", NOW), 5);
    same([res.status, (await res.json()).code, res.headers.get("content-type").includes("json")], [503, -1001, true], "503");
  `)));
});

describe("order-book depth read by the real reader (SEEDS-005)", () => {
  test("600 asks then 600 bids behind a 1,000-row cap: both sides are whole and the best prices are right", () => ok(run(`
    // Asks 3.000 up to 3.599 get the first 600 ids; bids 1.600 up to 2.199 the next 600. One level per order.
    db.tables.orders = [
      ...Array.from({ length: 600 }, (_, i) => order(i, "sell", Number((3 + i / 1000).toFixed(3)))),
      ...Array.from({ length: 600 }, (_, i) => order(600 + i, "buy", Number((1.6 + i / 1000).toFixed(3)))),
    ];
    const full = await market.readOrderBook("TXC_TSD", 1000);
    same([full.asks.length, full.bids.length, full.bids[0].price, full.asks[0].price], [600, 600, 2.199, 3], "full depth");
    same([full.totals.bidLevels, full.totals.askLevels, full.totals.bidSize, full.totals.askSize], [600, 600, 600, 600], "totals");
    const few = await market.readOrderBook("TXC_TSD", 5);
    same([few.bids.length, few.asks.length, few.bids[0].price, few.asks[0].price, few.bids[4].price], [5, 5, 2.199, 3, 2.195], "five levels");
    same([few.totals.bidLevels, few.totals.askLevels], [600, 600], "totals do not depend on the limit");
    const depth = await api.buildDepth({ id: "TXC_TSD", base: "TXC", quote: "TSD" }, 1000);
    same([depth.bids.length, depth.asks.length, depth.bids[0][0], depth.asks[0][0]], [600, 600, "2.19900000", "3.00000000"], "public depth");
    const terminal = await market.fetchOrderBook("TXC_TSD");
    same([terminal.bids.length, terminal.asks.length, terminal.bids[0].price], [50, 50, 2.199], "terminal keeps 50 levels");
  `)));
  test("orders at one price are added together even when they arrive on different pages", () => ok(run(`
    db.tables.orders = [
      ...Array.from({ length: 1500 }, (_, i) => order(i, "buy", 2)),
      order(5000, "buy", 2, { amount: 5, filled: 4 }), order(5001, "buy", 2, { amount: 3, filled: 3 }), order(5002, "buy", 1.5),
      order(5003, "sell", 4, { status: "partial", amount: 2, filled: 0.5 }), order(5004, "sell", 4), order(5005, "sell", 9, { status: "cancelled" }),
    ];
    const book = await market.readOrderBook("TXC_TSD", 1);
    same(book.bids, [{ price: 2, amount: 1501, total: 1501 }], "one bid level");
    same(book.asks, [{ price: 4, amount: 2.5, total: 2.5 }], "one ask level");
    same([book.totals.bidLevels, book.totals.askLevels, book.spread, book.mid], [2, 1, 2, 3], "totals");
  `)));
  test("an order placed while the book is being read is never counted twice", () => ok(run(`
    db.tables.orders = Array.from({ length: 1200 }, (_, i) => order(i * 2 + 10, "buy", 2));
    db.beforeRead = (table, n) => { if (table === "orders" && n === 2) db.tables.orders.push(order(3, "buy", 2), order(9000, "buy", 2)); };
    const book = await market.readOrderBook("TXC_TSD", 10);
    same(book.bids[0].amount, 1201, "no repeat");
  `)));
  test("a book that can't be read in full is an error for the public API and never a partial book on the page", () => ok(run(`
    db.tables.orders = Array.from({ length: 1500 }, (_, i) => order(i, i < 750 ? "sell" : "buy", i < 750 ? 3 + i : 1 + i / 10000));
    db.failRead = (table, n) => table === "orders" && n === 2;
    let threw = false;
    try { await market.readOrderBook("TXC_TSD", 100); } catch (e) { threw = /unavailable/.test(e.message); }
    if (!threw) throw new Error("a failed page must fail the book");
    db.reads = {};
    const page = await market.fetchOrderBook("TXC_TSD");
    same([page.bids.length, page.asks.length, page.mid, page.unavailable], [0, 0, null, true], "no partial book, and marked as not loaded");
    db.reads = {};
    const res = await api.marketData(() => api.buildDepth({ id: "TXC_TSD", base: "TXC", quote: "TSD" }, 100), 2);
    same(res.status, 503, "depth 503");
    db.reads = {};
    same(await market.fetchOpenOrders("TXC_TSD"), null, "level 3 feed");
  `)));
  test("an empty market is an empty book, not a loading problem; a row cap below the page size loses nothing", () => ok(run(`
    same([(await market.fetchOrderBook("TXC_TSD")).unavailable, (await market.readOrderBook("TXC_TSD", 5)).bids], [undefined, []], "empty market");
    db.cap = 7;
    db.tables.orders = Array.from({ length: 40 }, (_, i) => order(i, "buy", 2));
    db.tables.trades = Array.from({ length: 33 }, (_, i) => trade(i, i + 1));
    same([(await market.readOrderBook("TXC_TSD", 5)).bids[0].amount, (await market.fetchDayStats("TXC_TSD", NOW)).count], [40, 33], "short pages are not the end");
  `)));
  test("the level-3 feed lists every open order, oldest first, past the row cap", () => ok(run(`
    db.tables.orders = Array.from({ length: 1300 }, (_, i) => order(i, i % 2 ? "buy" : "sell", i % 2 ? 2 : 3));
    const all = await market.fetchOpenOrders("TXC_TSD");
    same([all.length, all.filter((o) => o.side === "buy").length], [1300, 650], "all orders");
  `)));
  test("the Bitcoin book reads only real-Bitcoin orders", () => ok(run(`
    db.tables.orders = [order(1, "buy", 90000, { pair: "BTC_TSD", settlement_model: "native_btc" }), order(2, "buy", 95000, { pair: "BTC_TSD", settlement_model: "wrapped" })];
    const book = await market.readOrderBook("BTC_TSD", 10);
    same(book.bids, [{ price: 90000, amount: 1, total: 1 }], "native only");
  `)));
});

test("fake data API: filters, order, limit and the per-request row cap", async () => {
  const db = fakeDb({ t: Array.from({ length: 25 }, (_, i) => ({ id: String(i).padStart(2, "0"), side: i % 2 ? "buy" : "sell" })) }, 10);
  const first = await (fakeClient(db).from("t").select().eq("side", "buy").order("id", { ascending: true }).limit(1000) as unknown as Promise<{ data: Row[] }>);
  if (first.data.length !== 10 || first.data[0]!["id"] !== "01") throw new Error("cap or order wrong");
  const next = await (fakeClient(db).from("t").select().eq("side", "buy").gt("id", "19").order("id", { ascending: true }).limit(1000) as unknown as Promise<{ data: Row[] }>);
  if (next.data.map((r) => r["id"]).join() !== "21,23") throw new Error("key filter wrong");
});
