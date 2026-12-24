import { expect, test } from "bun:test";

test("QA-0113: a valid fill cancels the maker's crumb and closes its approval", () => {
  const script = `
    import { mock } from "bun:test";
    const updates = [], ended = [];
    mock.module("@/lib/set-asides.server", () => ({ withPocketSpendLock: async (_id, run) => run() }));
    mock.module("@/lib/settle/confirm.server", () => ({ tradingFrozenReason: async () => null }));
    mock.module("@/lib/order-pause.server", () => ({ orderPauseFor: async () => ({ paused: false }) }));
    mock.module("@/lib/sentinel/pause.server", () => ({ sentinelPauseProblem: async () => null }));
    mock.module("@/lib/order-book.server", () => ({ opposingBook: async () => [{ id: "maker-order", user_id: "maker-user", amount: 15.00005, filled: 0, price: 1 }] }));
    mock.module("@/lib/order-readiness", () => ({ payLegOf: () => "tsd", payAmountOf: (_side, amount, price) => amount * price, repeatFailureMessage: () => "paused" }));
    mock.module("@/lib/pocket-send/trade.server", () => ({ orderPayProblem: async () => null }));
    mock.module("@/lib/order-approval/order-approval.server", () => ({ endOrderApprovals: async (ids) => { ended.push(...ids); } }));
    mock.module("@/lib/alerts.server", () => ({ alertOrderFilled: async () => {} }));
    mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from(table) {
      if (table === "orders") return {
        insert() { return { select() { return { single: async () => ({ data: { id: "taker-order" }, error: null }) }; } }; },
        update(patch) {
          updates.push(patch);
          const q = {
            eq() { return q; }, in() { return q; },
            select() { return Promise.resolve({ data: patch.filled === 15 ? [{ id: "maker-order" }] : [], error: null }); },
            then(resolve, reject) { return Promise.resolve({ data: null, error: null }).then(resolve, reject); },
          };
          return q;
        },
      };
      if (table === "trades") return { insert() { return { select() { return { single: async () => ({ data: { id: "trade-one" }, error: null }) }; } }; } };
      if (table === "escrows" || table === "trade_events") return { insert: async () => ({ data: null, error: null }) };
      throw Error("Unexpected table " + table);
    } } }));
    const { matchOrder } = await import("./src/lib/trading.server.ts");
    const result = await matchOrder("taker-user", "TSD_TXC", { side: "buy", amount: 15, price: 1 });
    const maker = updates.find((row) => row.filled === 15);
    const taker = updates.find((row) => row.status === "filled");
    if (!maker || maker.status !== "cancelled" || maker.cancel_reason !== "below_minimum") throw Error("Maker crumb remained on the book");
    if (!taker) throw Error("Taker did not finish the valid fill");
    if (ended.length !== 0) throw Error("Parent approval ended before the valid fill derived its approval");
    if (ended.length !== 0) throw Error("A committed fill's parent approval must stay available for recovery");
    if (result.tradeIds.length !== 1 || result.filled !== 15) throw Error("Valid fill was not preserved");
  `;
  const result = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe", timeout: 10_000 });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
});
