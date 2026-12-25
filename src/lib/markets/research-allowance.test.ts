import { describe, expect, test } from "bun:test";

// Isolated mocks exercise the real counter and both paid-research modules.
const setup = `
import { mock, expect } from "bun:test";
let count = 0, error = null, throws = false, unreadable = false, cached = false;
let headers = new Headers({ "cf-connecting-ip": "192.0.2.1" });
let providerCalls = 0, counterCalls = 0;
mock.module("@tanstack/react-start/server", () => ({ getRequest: () => ({ headers }) }));
mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc: async (name, args) => {
  counterCalls++; expect(name).toBe("api_bump_rate"); expect(args._key.startsWith("quote:")).toBe(true);
  if (throws) throw new Error("offline");
  return { data: unreadable ? null : ++count, error };
} } }));
mock.module("@/lib/cache/shared-cache.server", () => ({ shared: async (key, opts, load) => cached ? { cached: true } : load() }));
process.env.CMC_API = "test-only";
globalThis.fetch = async (url) => { providerCalls++; return new Response(JSON.stringify({ data: String(url).includes("/map?") ? [] : {} })); };
const search = await import("./src/lib/markets/coin-search.server.ts");
const research = await import("./src/lib/markets/coin-research.server.ts");
const { ipAllowed } = await import("./src/lib/ip-rate.server.ts");
const loaders = [() => search.coinList(), () => search.anyCoinProfile(1), () => research.coinProfiles(), () => research.coinPairs("btc-tsd"), () => research.coinNews("btc-tsd")];
`;

async function check(script: string) {
  const child = Bun.spawn(["bun", "-e", setup + script], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
  ]);
  expect({ code, stdout, stderr }).toEqual({ code: 0, stdout: "", stderr: "" });
}

describe("public research paid-call allowance", () => {
  test("40th paid call is allowed, 41st is refused before provider access", () => check(`
    count = 39; await search.coinList(); expect(providerCalls).toBe(1);
    await expect(search.coinList()).rejects.toThrow("Too many requests"); expect(providerCalls).toBe(1);
  `));
  test("every paid research loader refuses when the counter reports an error", () => check(`
    error = { message: "offline" };
    for (const load of loaders) await expect(load()).rejects.toThrow("Too many requests");
    expect(providerCalls).toBe(0);
  `));
  test("thrown or unreadable counters refuse paid access", () => check(`
    throws = true; await expect(search.coinList()).rejects.toThrow("Too many requests");
    throws = false; unreadable = true; await expect(search.coinList()).rejects.toThrow("Too many requests");
    expect(providerCalls).toBe(0);
  `));
  test("missing connection identity refuses before counter or provider access", () => check(`
    headers = new Headers(); await expect(search.coinList()).rejects.toThrow("Too many requests");
    expect(counterCalls).toBe(0); expect(providerCalls).toBe(0);
  `));
  test("cached public research bypasses paid counters even during an outage", () => check(`
    cached = true; throws = true;
    for (const load of loaders) expect(await load()).toEqual({ cached: true });
    expect(counterCalls).toBe(0); expect(providerCalls).toBe(0);
  `));
  test("two-call coin profiles count each outbound paid call", () => check(`
    await search.anyCoinProfile(1); expect(counterCalls).toBe(2); expect(providerCalls).toBe(2);
  `));
  test("existing non-research callers keep their fail-open behavior", () => check(`
    throws = true; expect(await ipAllowed("quote", headers, 40)).toBe(true);
    expect(await ipAllowed("quote", headers, 40, true)).toBe(false);
  `));
});