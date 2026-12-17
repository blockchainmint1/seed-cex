import { expect, test } from "bun:test";

test("MP1: only the named return checkout is re-read from NectarPay", () => {
  const script = `
    import { mock } from "bun:test";
    const USER = "11111111-1111-4111-8111-111111111111";
    const ROW = "0b0e3a52-1111-4222-8333-444455556666";
    const filters = [];
    const reads = [];
    mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from(table) {
      if (table !== "plan_invoices") throw Error("unexpected table " + table);
      const q = {
        select() { return q; },
        eq(key, value) { filters.push([key, value]); return q; },
        not() { return q; },
        gte() { return q; },
        limit: async () => ({ data: [{ id: ROW, invoice_id: "inv_return" }] }),
      };
      return q;
    } } }));
    mock.module("@/lib/nectarpay.server", () => ({
      getInvoice: async (id) => {
        reads.push(id);
        return { id, status: "pending", fiat_amount: 9, order_id: "plan-" + ROW };
      },
    }));
    const { reconcilePlanPayments } = await import("@/lib/billing/plans.server");
    if (await reconcilePlanPayments(USER, "not-a-checkout")) throw Error("invalid return id was accepted");
    if (filters.length || reads.length) throw Error("an ordinary load without a valid return id reached the database or provider");
    if (await reconcilePlanPayments(USER, ROW)) throw Error("a pending invoice was reported as paid");
    for (const expected of [["id", ROW], ["user_id", USER], ["status", "pending"]]) {
      if (!filters.some((f) => f[0] === expected[0] && f[1] === expected[1])) throw Error("missing filter " + expected[0]);
    }
    if (reads.length !== 1 || reads[0] !== "inv_return") throw Error("the named checkout was not read exactly once");
  `;
  const result = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe", timeout: 20_000 });
  expect(new TextDecoder().decode(result.stderr)).toBe("");
  expect(result.exitCode).toBe(0);
});
