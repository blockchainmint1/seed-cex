import { expect, test } from "bun:test";

test("the shared server TSD guard subtracts trades and fails closed before any swap can spend", () => {
  const script = `
    import { mock } from "bun:test";
    let held = { total: 9940 };
    mock.module("@/lib/omni.server", () => ({ fetchOmniBalance: async () => ({ online: true, balance: 10000 }) }));
    mock.module("@/lib/set-asides.server", () => ({ setAsideFor: async () => {
      if (held === null) throw new Error("read failed");
      return held;
    } }));
    mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: () => {
      const q = { select: () => q, eq: () => q, not: () => q, then: (resolve) => resolve({ data: [], error: null }) };
      return q;
    } } }));
    const { freeTsdFor } = await import("./src/lib/xchain/tsd-route.server.ts");
    if (await freeTsdFor("test-member", "test-pocket") !== 60) throw new Error("Committed TSD exposed");
    held = { total: 10000 };
    if (await freeTsdFor("test-member", "test-pocket") !== 0) throw new Error("Fully committed TSD exposed");
    held = null;
    if (await freeTsdFor("test-member", "test-pocket") !== null) throw new Error("Failed read exposed TSD");
  `;
  const result = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe" });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
});