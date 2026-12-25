import { describe, expect, test } from "bun:test";

// Each run isolates module mocks from the rest of the settlement/provider tests.
const setup = `
import { mock, expect } from "bun:test";
const address = "0x" + "a".repeat(40);
let providerCalls = 0;
let linked = null;
let savedOwner = null;
let legacyOwner = null;
let databaseFails = false;
const filters = [];
mock.module("@tanstack/react-start", () => ({ createServerFn: () => {
  let middleware = [], validate;
  const builder = {
    middleware(value) { middleware = value; return builder; },
    inputValidator(value) { validate = value; return builder; },
    handler(fn) { return async ({ data, userId }) => {
      let context = {};
      for (const step of middleware) context = { ...context, ...await step(userId) };
      return fn({ data: validate(data), context });
    }; },
  };
  return builder;
} }));
mock.module("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: async (userId) => {
  if (!userId) throw new Error("Unauthorized");
  return { userId };
} }));
mock.module("@/lib/ip-rate.server", () => ({ requireIpAllowance: async () => {} }));
mock.module("@/lib/pocket-send/pocket.server", () => ({ activeLink: async () => linked }));
mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from(table) {
  const where = {};
  return { select() { return this; }, eq(key, value) { where[key] = value; filters.push([table, key, value]); return this; },
    async limit() { return { data: !databaseFails && savedOwner === where.user_id && where.address_lc === address ? [{ link_id: "saved-link" }] : [], error: databaseFails ? { message: "offline" } : null }; },
    async maybeSingle() { return { data: !databaseFails && legacyOwner === where.user_id ? { evm_address: address } : null, error: databaseFails ? { message: "offline" } : null }; }
  };
} } }));
mock.module("@/lib/evm.server", () => ({ fetchEvmBalances: async (chain, from) => { providerCalls++; return [{ chain, address: from }]; } }));
const { getEvmBalances, getEvmPortfolio, getEvmTokenRows } = await import("./src/lib/evm.functions.ts");
const request = (userId, from = address) => getEvmBalances({ userId, data: { chain: "ethereum", address: from } });
`;

async function check(script: string) {
  const child = Bun.spawn(["bun", "-e", setup + script], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
  ]);
  expect({ code, stdout, stderr }).toEqual({ code: 0, stdout: "", stderr: "" });
}

describe("paid EVM lookup access", () => {
  test("anonymous callers are denied before a paid provider read", () => check(`
    await expect(request()).rejects.toThrow("Unauthorized"); expect(providerCalls).toBe(0);
  `));
  test("a member cannot query another address", () => check(`
    linked = { addresses: { ethereum: "0x" + "b".repeat(40) } };
    savedOwner = "someone-else"; legacyOwner = "someone-else";
    await expect(request("member")).rejects.toThrow("isn't one of your pocket addresses"); expect(providerCalls).toBe(0);
  `));
  test("a member's linked address works without case sensitivity", () => check(`
    linked = { addresses: { ethereum: address.toUpperCase() } };
    expect(await request("member")).toEqual([{ chain: "ethereum", address }]); expect(providerCalls).toBe(1);
  `));
  test("saved pocket ownership is scoped to the verified member and address", () => check(`
    savedOwner = "member";
    expect(await request("member")).toEqual([{ chain: "ethereum", address }]);
    expect(filters).toContainEqual(["pocket_addresses", "user_id", "member"]);
    expect(filters).toContainEqual(["pocket_addresses", "address_lc", address]); expect(providerCalls).toBe(1);
  `));
  test("the member's legacy wallet address remains supported", () => check(`
    legacyOwner = "member";
    expect(await request("member")).toEqual([{ chain: "ethereum", address }]);
    expect(filters).toContainEqual(["wallets", "user_id", "member"]); expect(providerCalls).toBe(1);
  `));
  test("unavailable ownership evidence cannot authorize a provider read", () => check(`
    databaseFails = true; savedOwner = "member"; legacyOwner = "member";
    await expect(request("member")).rejects.toThrow("isn't one of your pocket addresses"); expect(providerCalls).toBe(0);
  `));
  test("portfolio and token paths continue refusing anonymous callers", () => check(`
    for (const lookup of [getEvmPortfolio, getEvmTokenRows]) {
      await expect(lookup({ data: { address } })).rejects.toThrow("Unauthorized");
    }
    expect(providerCalls).toBe(0);
  `));
  test("portfolio and token paths retain the same ownership boundary", () => check(`
    savedOwner = "someone-else"; legacyOwner = "someone-else";
    for (const lookup of [getEvmPortfolio, getEvmTokenRows]) {
      await expect(lookup({ userId: "member", data: { address } })).rejects.toThrow("isn't one of your pocket addresses");
    }
    expect(providerCalls).toBe(0);
  `));
});