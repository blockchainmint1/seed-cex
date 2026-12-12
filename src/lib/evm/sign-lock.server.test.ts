import { beforeEach, describe, expect, mock, test } from "bun:test";

let rows: Array<{ id: string }> = [];
let fail = false;
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => ({
      select: () => ({
        eq() { return this; },
        ilike() { return this; },
        limit: () => Promise.resolve({ data: fail ? null : rows, error: fail ? { message: "offline" } : null }),
      }),
    }),
  },
}));

beforeEach(() => { rows = []; fail = false; });

describe("QA-0115 durable EVM nonce evidence", () => {
  test("an unused nonce may be signed", async () => {
    const { assertEvmNonceAvailable } = await import("./sign-lock.server");
    await expect(assertEvmNonceAvailable("ethereum", "0xabc", 12)).resolves.toBeUndefined();
  });

  test("a nonce with earlier Seeds payment evidence cannot be signed again", async () => {
    rows = [{ id: "earlier-payment" }];
    const { assertEvmNonceAvailable } = await import("./sign-lock.server");
    await expect(assertEvmNonceAvailable("ethereum", "0xabc", 12)).rejects.toThrow("Another send from your pocket");
  });

  test("an evidence read failure refuses the send", async () => {
    fail = true;
    const { assertEvmNonceAvailable } = await import("./sign-lock.server");
    await expect(assertEvmNonceAvailable("ethereum", "0xabc", 12)).rejects.toThrow("Couldn't check earlier payment evidence");
  });
});
