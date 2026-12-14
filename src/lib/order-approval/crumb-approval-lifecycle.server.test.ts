import { expect, test } from "bun:test";

test("QA-0113: a committed fill keeps its parent approval available for recovery", () => {
  const script = `
    import { mock } from "bun:test";
    const derived = [], cancelled = [];
    const makerParent = { id: "maker-parent", status: "approved", expires_at: new Date(Date.now() + 3600_000).toISOString(), user_id: "maker-user", link_id: "link", from_address: "from", leg: "txc", amount: 15.00005, meta: { side: "sell", price: "1" } };
    const takerParent = { id: "taker-parent", status: "approved", expires_at: new Date(Date.now() + 3600_000).toISOString(), user_id: "taker-user", link_id: "link", from_address: "from", leg: "tsd", amount: 15, meta: { order_type: "limit", line: "Buy 15 TXC" } };
    let request = { id: "taker-order", user_id: "taker-user", pair: "TSD_TXC", side: "buy", order_type: "limit", price: 1, amount: 15, slippage_pct: null, status: "pending" };
    const trade = { id: "trade-one", side: "buy", price: 1, taker_id: "taker-user", maker_id: "maker-user", taker_order_id: "taker-order", maker_order_id: "maker-order" };
    mock.module("@/lib/pocket-send/pocket.server", () => ({ pocketSender: async () => ({ ok: true, address: "from", link: { id: "link" } }) }));
    mock.module("@/lib/pocket-send/approvals.server", () => ({ cancelApprovals: async ({ refId }) => { if (derived.length === 0) throw Error("Parent closed before fill derivation"); cancelled.push(refId); makerParent.status = "cancelled"; return 1; } }));
    mock.module("@/lib/trading.server", () => ({ matchOrder: async () => ({ orderId: "taker-order", type: "limit", filled: 15, resting: 0, cancelled: 0.00005, avgPrice: 1, limitPrice: 1, tradeIds: ["trade-one"] }) }));
    mock.module("@/lib/autosettle.server", () => ({ autoSettleTrades: async () => {
      const { fillApprovalFromOrder } = await import("./src/lib/order-approval/order-approval.server.ts");
      const got = await fillApprovalFromOrder(trade, "txc", "maker-user", { amount: 15, to: "destination" });
      if (got.kind !== "approved") throw Error("Valid fill could not derive approval: " + (got.kind === "problem" ? got.reason : "none"));
      return [];
    } }));
    mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from(table) {
      if (table === "order_requests") return {
        update(patch) { Object.assign(request, patch); const q = { eq() { return q; }, or() { return q; }, select() { return Promise.resolve({ data: [{ ...request }] }); }, then(resolve, reject) { return Promise.resolve({ data: null, error: null }).then(resolve, reject); } }; return q; },
        select() { const q = { eq() { return q; }, maybeSingle: async () => ({ data: request, error: null }) }; return q; },
      };
      if (table === "orders") return { select() { const q = { in() { return q; }, eq() { return q; }, maybeSingle: async () => ({ data: null, error: null }), then(resolve, reject) { return Promise.resolve({ data: [{ id: "maker-order" }], error: null }).then(resolve, reject); } }; return q; } };
      if (table === "trades") return { select() { const q = { eq() { return q; }, then(resolve, reject) { return Promise.resolve({ data: [trade], error: null }).then(resolve, reject); } }; return q; } };
      if (table === "send_approvals") {
        const filters = {};
        const q = {
          select() { return q; }, eq(key, value) { filters[key] = value; return q; }, in() { return q; }, order() { return q; },
          limit() { return q; },
          maybeSingle: async () => ({ data: filters.id === "taker-parent" ? takerParent : filters.ref_id === "maker-order" && filters.purpose === "order" ? makerParent : null, error: null }),
          then(resolve, reject) { return Promise.resolve({ data: derived.map((row) => ({ ...row, status: "approved", txid: null, error: null })), error: null }).then(resolve, reject); },
        };
        return {
          ...q,
          insert(row) { const full = { ...row, id: "derived-fill", telegram_chat_id: null, telegram_message_id: null }; derived.push(full); return { select() { return { single: async () => ({ data: full, error: null }) }; } }; },
          update() { const u = { eq() { return u; }, then(resolve, reject) { return Promise.resolve({ data: null, error: null }).then(resolve, reject); } }; return u; },
        };
      }
      throw Error("Unexpected table " + table);
    } } }));
    const { continueOrderRequest, fillApprovalFromOrder } = await import("./src/lib/order-approval/order-approval.server.ts");
    await continueOrderRequest({ ...takerParent, ref_id: "taker-order", purpose: "order", decided_at: null, telegram_chat_id: null, telegram_message_id: null });
    if (derived.length !== 1 || derived[0].amount !== 15 || derived[0].meta.order_approval_id !== "maker-parent") throw Error("Exact fill approval missing: " + JSON.stringify({ request, derived }));
    if (cancelled.length !== 0 || makerParent.status !== "approved") throw Error("A committed fill's parent approval was closed");
  `;
  const result = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe", timeout: 10_000 });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
});
