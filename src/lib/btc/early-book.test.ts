import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { PATH_BY_KEY } from "@/lib/paths/registry";

/**
 * SEEDS-018: the real candidate query (order-book.server.ts), the real book readers (market.server.ts)
 * and the real early-access rule (early-book.server.ts) against the in-memory data API.
 * Synthetic members and orders only.
 */
const run = (body: string) => Bun.spawnSync(["bun", "-e", `
  import { mock } from "bun:test";
  const { fakeDb, fakeClient } = await import("./src/lib/testing/fake-data-api.ts");
  const db = fakeDb({ orders: [], user_roles: [{ user_id: "beta-1", role: "beta" }, { user_id: "beta-2", role: "beta" }, { user_id: "admin-1", role: "admin" }] }, 1000);
  mock.module("@supabase/supabase-js", () => ({ createClient: () => fakeClient(db) }));
  mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: fakeClient(db) }));
  process.env.SUPABASE_URL = "http://localhost"; process.env.SUPABASE_PUBLISHABLE_KEY = "test";
  const { opposingBook } = await import("./src/lib/order-book.server.ts");
  const { matchableOwners, bookOrderIds } = await import("./src/lib/btc/early-book.server.ts");
  const market = await import("./src/lib/market.server.ts");
  const { applyPathStates } = await import("./src/lib/paths/state.ts");
  const same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(what + ": got " + JSON.stringify(a) + ", wanted " + JSON.stringify(b)); };
  let n = 0;
  const order = (user_id, side, price, extra = {}) => { const o = { id: "o" + String(++n).padStart(5, "0"), user_id, pair: "BTC_TSD", settlement_model: "native_btc", side, price, amount: 1, filled: 0, status: "open", created_at: new Date(1_800_000_000_000 + n * 1000).toISOString(), ...extra }; db.tables.orders.push(o); return o; };
  /** What a new order from this member would be matched against, exactly as the matcher asks. */
  const candidates = async (taker, takerSide, limit) => (await opposingBook(taker, "BTC_TSD", takerSide === "buy" ? "sell" : "buy", takerSide, limit, await matchableOwners("BTC_TSD"))).map((o) => o.user_id + "@" + o.price);
  const book = async () => { const b = await market.readOrderBook("BTC_TSD", 50); return { asks: b.asks.map((l) => [l.price, l.amount]), bids: b.bids.map((l) => [l.price, l.amount]) }; };
  console.error = () => {};
  ${body}
`], { stdout: "pipe", stderr: "pipe" });
const ok = (r: ReturnType<typeof run>) => { expect(r.stderr.toString()).toBe(""); expect(r.exitCode).toBe(0); };

describe("the Bitcoin book going from open to early access (SEEDS-018)", () => {
  test("a public resting order is on the book while open; after the switch it is never chosen and never shown, and returns when the book reopens", () => ok(run(`
    applyPathStates({ btc_market: "open" });
    order("member-1", "sell", 90000);                       // placed by an ordinary member while the book was open
    same(await candidates("beta-1", "buy", 90000), ["member-1@90000"], "open: anyone's order can be matched");
    same(await book(), { asks: [[90000, 1]], bids: [] }, "open: shown");

    applyPathStates({ btc_market: "testers" });
    order("beta-2", "sell", 90000);                          // a new eligible order at the same price
    same(await candidates("beta-1", "buy", 90000), ["beta-2@90000"], "early access: only the eligible order is chosen");
    same(await book(), { asks: [[90000, 1]], bids: [] }, "early access: the book shows one unit at 90,000, the one that can trade");
    same((await market.fetchOpenOrders("BTC_TSD")).length, 1, "the full-depth feed agrees");
    same(db.tables.orders.map((o) => o.status), ["open", "open"], "nothing was cancelled");

    applyPathStates({ btc_market: "open" });
    same((await candidates("beta-1", "buy", 90000)).sort(), ["beta-2@90000", "member-1@90000"], "open again: the old order is back, untouched");
    same(await book(), { asks: [[90000, 2]], bids: [] }, "open again: both shown");
  `)));
  test("old public orders at better prices never crowd out the orders that can trade", () => ok(run(`
    applyPathStates({ btc_market: "testers" });
    for (let i = 0; i < 40; i++) order("member-" + i, "sell", 80000 + i);   // 40 better-priced orders nobody can match
    order("beta-2", "sell", 90000);
    same(await candidates("beta-1", "buy", 95000), ["beta-2@90000"], "the eligible order is found past 40 others");
    same(await candidates("beta-1", "buy", null), ["beta-2@90000"], "a market order is priced from it too");
    same(await book(), { asks: [[90000, 1]], bids: [] }, "the page shows the executable book only");
  `)));
  test("a member who leaves early access with an order outstanding: the order leaves the book at once", () => ok(run(`
    applyPathStates({ btc_market: "testers" });
    order("beta-2", "buy", 88000); order("admin-1", "buy", 87000);
    same(await candidates("beta-1", "sell", 80000), ["beta-2@88000", "admin-1@87000"], "both are in the group");
    db.tables.user_roles = db.tables.user_roles.filter((r) => r.user_id !== "beta-2");   // removed from early access
    same(await candidates("beta-1", "sell", 80000), ["admin-1@87000"], "no longer chosen");
    same(await book(), { asks: [], bids: [[87000, 1]] }, "no longer shown");
    same(db.tables.orders[0].status, "open", "still the member's own order, not cancelled");
  `)));
  test("with nobody in early access nothing can match; off and open don't look anyone up", () => ok(run(`
    order("member-1", "sell", 90000);
    applyPathStates({ btc_market: "testers" });
    db.tables.user_roles = [];
    same([await candidates("member-2", "buy", 95000), await book()], [[], { asks: [], bids: [] }], "empty group");
    db.reads = {};
    for (const state of ["off", "open"]) { applyPathStates({ btc_market: state }); same([await matchableOwners("BTC_TSD"), await bookOrderIds("BTC_TSD")], [null, null], state); }
    applyPathStates({ btc_market: "testers" });
    same([await matchableOwners("TXC_TSD"), await bookOrderIds("TXC_TSD")], [null, null], "other markets are never filtered");
    same(db.reads.user_roles ?? 0, 0, "no lookup when the rule doesn't apply");
  `)));
  test("if who is in early access can't be read, nothing is matched and the book is unavailable, not shown unfiltered", () => ok(run(`
    applyPathStates({ btc_market: "testers" });
    order("member-1", "sell", 90000); order("beta-2", "sell", 91000);
    db.failRead = (table) => table === "user_roles";
    let threw = false; try { await candidates("beta-1", "buy", 95000); } catch (e) { threw = /early access/.test(e.message); }
    same(threw, true, "the matcher refuses");
    let bookThrew = false; try { await market.readOrderBook("BTC_TSD", 50); } catch (e) { bookThrew = /unavailable/.test(e.message); }
    const page = await market.fetchOrderBook("BTC_TSD");
    same([bookThrew, page.asks.length, page.unavailable], [true, 0, true], "the book is unavailable");
  `)));
  test("a group larger than one page of rows is read whole", () => ok(run(`
    applyPathStates({ btc_market: "testers" });
    db.cap = 50;
    for (let i = 0; i < 180; i++) db.tables.user_roles.push({ user_id: "t" + String(i).padStart(4, "0"), role: "beta" });
    order("t0179", "sell", 90000);
    same([(await matchableOwners("BTC_TSD")).length, await candidates("beta-1", "buy", 95000)], [183, ["t0179@90000"]], "the last member's order is found");
  `)));
});

describe("the wiring and the operator's instructions (SEEDS-018)", () => {
  test("the matcher and the price shown at the tap both ask for the same eligible owners, in the query", () => {
    expect(readFileSync("src/lib/trading.server.ts", "utf8")).toContain("await opposingBook(userId, pair, opposite, input.side, isMarket ? null : input.price, await matchableOwners(pair))");
    expect(readFileSync("src/lib/order-approval/order-approval.server.ts", "utf8")).toContain('opposingBook(userId, pair, opposite, input.side, null, await (await import("@/lib/btc/early-book.server")).matchableOwners(pair))');
    const query = readFileSync("src/lib/order-book.server.ts", "utf8");
    expect(query.indexOf('query.in("user_id", onlyOwners)')).toBeGreaterThan(0);
    expect(query.indexOf('query.in("user_id", onlyOwners)')).toBeLessThan(query.indexOf(".limit(25)"));
  });
  test("the Paths page says what really happens to other members' orders, and no longer promises more", () => {
    const p = PATH_BY_KEY.btc_market as { test: readonly string[]; whenOff?: string };
    expect(p.test.join(" ")).not.toMatch(/so they can only match each other/);
    expect(p.test[0]).toMatch(/an order left by anyone else .* is hidden from the book and never matched until the book is open to everyone again/);
    expect(p.test[1]).toMatch(/should be empty or show only your test accounts' orders/);
    expect(p.whenOff).toMatch(/Going back from open to early access takes other members' orders off the book \(hidden and never matched\) without cancelling them/);
  });
  test("a member outside early access is told their earlier order is off the book and still theirs", async () => {
    const { nativeBtcMarketProblem } = await import("@/lib/chains");
    expect(nativeBtcMarketProblem(false, "testers")).toMatch(/off the book until it reopens; it is still yours and you can cancel it/);
  });
});

describe("a Bitcoin book trade already under way when the switch changes (real leg code)", () => {
  // The real reservePocketLeg up to its market gate. A leg that passes the gate stops at the next check
  // ("sends automatically once both sides approve"), which is how this test tells "let through" from "refused".
  const leg = (body: string) => Bun.spawnSync(["bun", "-e", `
    import { mock } from "bun:test";
    const { fakeDb, fakeClient } = await import("./src/lib/testing/fake-data-api.ts");
    const db = fakeDb({ trades: [], user_roles: [{ user_id: "beta-1", role: "beta" }, { user_id: "beta-2", role: "beta" }] }, 1000);
    mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: fakeClient(db) }));
    const { reservePocketLeg } = await import("./src/lib/pocket-send/trade.server.ts");
    const { applyPathStates } = await import("./src/lib/paths/state.ts");
    const same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(what + ": got " + JSON.stringify(a) + ", wanted " + JSON.stringify(b)); };
    const trade = (id, maker, taker, first_sent_at) => db.tables.trades.push({ id, status: "matched", side: "buy", amount: 0.001, price: 90000, pair: "BTC_TSD", maker_id: maker, taker_id: taker, settle_started_at: null, first_sent_at });
    /** "refused" by the market gate, or "passed" it. */
    const gate = async (user, id) => { try { await reservePocketLeg(user, id, "tsd"); return "passed"; } catch (e) { return /BTC \\/ TSD order book/.test(e.message) ? "refused" : /sends automatically once both sides approve/.test(e.message) ? "passed" : "other: " + e.message; } };
    ${body}
  `], { stdout: "pipe", stderr: "pipe" });
  test("nothing sent yet: refused when off, and in early access unless both sides are in the group", () => ok(leg(`
    trade("t-both", "beta-1", "beta-2", null); trade("t-mixed", "beta-1", "member-1", null);
    applyPathStates({ btc_market: "off" });
    same([await gate("beta-1", "t-both"), await gate("beta-1", "t-mixed")], ["refused", "refused"], "off");
    applyPathStates({ btc_market: "testers" });
    same([await gate("beta-1", "t-both"), await gate("beta-1", "t-mixed"), await gate("member-1", "t-mixed")], ["passed", "refused", "refused"], "early access");
    applyPathStates({ btc_market: "open" });
    same([await gate("beta-1", "t-both"), await gate("member-1", "t-mixed")], ["passed", "passed"], "open");
  `)));
  test("first payment already recorded: the other side's leg is let through whatever the switch says", () => ok(leg(`
    trade("t-paid", "beta-1", "member-1", "2026-12-26T10:00:00.000Z");
    for (const state of ["off", "testers", "open"]) { applyPathStates({ btc_market: state }); same([await gate("beta-1", "t-paid"), await gate("member-1", "t-paid")], ["passed", "passed"], state); }
  `)));
});
