import { beforeEach, describe, expect, mock, test } from "bun:test";

let rows: Array<{ id: string }> = [];
let tsdRows: Array<{ id: string }> = [];
let fail = false;
let providerNonce: number | null = 12;
let checkedNonces: number[] = [];

mock.module("@/lib/evm.server", () => ({
  fetchNonce: async () => providerNonce,
}));

mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => ({
      select: () => ({
        eq(field: string, value: unknown) { if (field === "sent_nonce") checkedNonces.push(Number(value)); return this; },
        ilike() { return this; },
        limit: () => Promise.resolve({ data: fail ? null : table === "tsd_routes" ? tsdRows : rows, error: fail ? { message: "offline" } : null }),
      }),
    }),
    rpc: async (name: string) => ({ data: name === "claim_evm_sign_lock" ? true : null, error: null }),
  },
}));

beforeEach(() => { rows = []; tsdRows = []; fail = false; providerNonce = 12; checkedNonces = []; });

describe("QA-0115 durable EVM nonce evidence", () => {
  test("a recorded TSD USDC payment also fences a stale provider nonce", async () => {
    tsdRows = [{ id: "tsd-payment" }];
    const { assertEvmNonceAvailable } = await import("./sign-lock.server");
    await expect(assertEvmNonceAvailable("ethereum", "0xabc", 12)).rejects.toThrow("Another send from your pocket");
    await expect(assertEvmNonceAvailable("base", "0xabc", 12)).resolves.toBeUndefined();
  });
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

  test("NG1: the shared lock checks every nonce used by a multi-step signer", async () => {
    const { withEvmSignLock } = await import("./sign-lock.server");
    const nonces = await withEvmSignLock("ethereum", "0xabc", async ({ nextNonce }) => [await nextNonce(), await nextNonce(), await nextNonce()]);
    expect(nonces).toEqual([12, 13, 14]);
    expect(checkedNonces).toEqual([12, 13, 14]);
  });

  test("NG1: earlier payment evidence stops the signer before it receives a nonce", async () => {
    rows = [{ id: "earlier-payment" }];
    let signed = false;
    const { withEvmSignLock } = await import("./sign-lock.server");
    await expect(withEvmSignLock("ethereum", "0xabc", async ({ nextNonce }) => {
      const nonce = await nextNonce();
      signed = true;
      return nonce;
    })).rejects.toThrow("Another send from your pocket");
    expect(signed).toBe(false);
  });

  test("NG1: a missing provider nonce fails busy before the callback", async () => {
    providerNonce = null;
    let called = false;
    const { withEvmSignLock, EvmSignBusy } = await import("./sign-lock.server");
    await expect(withEvmSignLock("ethereum", "0xabc", async () => { called = true; return "signed"; })).rejects.toBeInstanceOf(EvmSignBusy);
    expect(called).toBe(false);
  });
});
