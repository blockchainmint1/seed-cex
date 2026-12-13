import { expect, test } from "bun:test";

test("OP1 production reconciliation releases a closed artifact-free parent with an empty evidence answer", () => {
  const script = `
    import { mock } from "bun:test";
    const route = {
      id: "route", user_id: "member", approval_origin: "direct", direction: "buy", coin: "BTC",
      coin_asset: "BTC.BTC", stage: "kept_usdc", amount_in: 25, shown_usdc: 25, usdc_amount: 24.9,
      tsd_txid: "input", usdc_txid: null, swap_send_id: "child", input_final_at: "confirmed",
      usdc_final_at: null, child_final_at: null, bridge_out_txid: "bridge", fee_eth_hold: 0.001,
      fee_txc_hold: 0.01, txc_address: "TXC", evm_address: "0xevm", coin_address: "BTC",
    };
    const child = {
      id: "child", parent_id: "route", txid: null, approve_txid: null, reset_txid: null,
      out_txid: null, status: "failed", signing_until: null, from_asset: "ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48",
      amount_in: 24.9,
    };
    let evidenceResult = { data: [], error: null };
    const calls = [];
    mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {
      from(table) {
        if (table === "tsd_routes") return { select: () => ({ eq: () => ({ single: async () => ({ data: route, error: null }) }) }) };
        const q = {
          select: () => q, eq: () => q, in: () => q, limit: () => q,
          then: (resolve) => resolve(table === "swap_sends" ? { data: [child], error: null } : evidenceResult),
        };
        return q;
      },
      rpc: async (name, args) => { calls.push({ name, args }); return { error: null }; },
    } }));
    const { reconcileTsdRouteCapacity } = await import("./src/lib/xchain/tsd-holds.server.ts");
    await reconcileTsdRouteCapacity("route");
    if (calls.length !== 1 || calls[0].name !== "reconcile_tsd_route_capacity") throw new Error("Wrong reconciliation call");
    if (JSON.stringify(calls[0].args._expected) !== "[]") throw new Error("Closed unsigned parent still expects holds: " + JSON.stringify(calls[0].args._expected));
    evidenceResult = { data: null, error: null };
    let refused = false;
    try { await reconcileTsdRouteCapacity("route"); } catch { refused = true; }
    if (!refused) throw new Error("An indeterminate evidence answer released holds");
    if (calls.length !== 1) throw new Error("An indeterminate answer reached reconciliation");
  `;
  const result = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe" });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
});
