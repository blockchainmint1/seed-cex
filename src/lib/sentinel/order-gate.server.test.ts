import { expect, test } from "bun:test";

/** Runs the real order gate and matcher in a fresh process with a stand-in database. */
function run(pauseRpc: string) {
  const script = `
    import { mock } from "bun:test";
    const writes = [];
    mock.module("@/lib/set-asides.server", () => ({ withPocketSpendLock: async (_id, run) => run() }));
    mock.module("@/lib/settle/confirm.server", () => ({ tradingFrozenReason: async () => null }));
    mock.module("@/lib/order-pause.server", () => ({ orderPauseFor: async () => ({ paused: false }) }));
    mock.module("@/lib/order-book.server", () => ({ opposingBook: async () => { writes.push("book read"); return []; } }));
    mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {
      rpc: async (name) => { if (name !== "sentinel_open_pauses") throw Error("Unexpected rpc " + name); ${pauseRpc} },
      from(table) { writes.push("table " + table); throw Error("Unexpected table " + table); },
    } }));
    console.error = () => {};
    const { orderGateProblem, matchOrder } = await import("./src/lib/trading.server.ts");
    const gate = await orderGateProblem("member");
    let matched = "matched";
    try { await matchOrder("member", "TSD_TXC", { side: "buy", amount: 15, price: 1 }); } catch (e) { matched = e.message; }
    process.stdout.write(JSON.stringify({ gate, matched, writes }));
  `;
  const result = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe", timeout: 10_000 });
  expect(result.stderr.toString()).toBe("");
  return JSON.parse(result.stdout.toString()) as { gate: string | null; matched: string; writes: string[] };
}

const PAUSED = "Trading is paused while the Seeds team checks a security alert. Nothing was placed, and your coins stay in your wallet. Please try again later.";
const UNKNOWN = "Seeds couldn't confirm that trading is open right now, so nothing was placed. Please try again in a minute.";

test("an open Sentinel pause refuses a new order and a match before the book or any table is touched", () => {
  const r = run(`return { data: [{ incident_id: "abc123", notice_type: "sentinel.sever", paused_at: "2026-12-30T00:00:00Z" }], error: null };`);
  expect(r).toEqual({ gate: PAUSED, matched: PAUSED, writes: [] });
});

test("a pause read that returns an error refuses", () => {
  const r = run(`return { data: null, error: { message: "down" } };`);
  expect(r).toEqual({ gate: UNKNOWN, matched: UNKNOWN, writes: [] });
});

test("a pause read that throws refuses", () => {
  const r = run(`throw Error("network");`);
  expect(r).toEqual({ gate: UNKNOWN, matched: UNKNOWN, writes: [] });
});

test("a pause read that returns something other than a list refuses", () => {
  const r = run(`return { data: null, error: null };`);
  expect(r).toEqual({ gate: UNKNOWN, matched: UNKNOWN, writes: [] });
});

test("no open pause: the gate passes and matching goes on to read the book", () => {
  const r = run(`return { data: [], error: null };`);
  expect(r.gate).toBeNull();
  expect(r.writes[0]).toBe("book read");
});
