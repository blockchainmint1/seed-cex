import { describe, expect, test } from "bun:test";

// Audit BL1: the real cache code, with only the database swapped for a fake row.
// Run in its own process so the module mock never reaches other tests.
const setup = `
import { mock, expect } from "bun:test";
let row = null, claim = true, writes = 0;
mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {
  from() { return {
    select() { return this; }, eq() { return this; },
    async maybeSingle() { return { data: row }; },
    async upsert(v) { writes++; row = { value: v.value, refreshed_at: v.refreshed_at }; return {}; },
  }; },
  async rpc() { return { data: claim }; },
} }));
const { sharedStamped, shared } = await import("./src/lib/cache/shared-cache.server.ts");
const { CACHE_TIMES, staleStamp } = await import("./src/lib/cache/shared-cache-rules.ts");
const B = CACHE_TIMES.balance;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const good = (v) => v.online;
const down = async () => ({ online: false, n: 0 });
const up = (n) => async () => ({ online: true, n });
let k = 0; const key = () => "t:" + (++k);
`;

async function check(script: string) {
  const child = Bun.spawn(["bun", "-e", setup + script], { stdout: "pipe", stderr: "pipe" });
  const [code, err] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  if (code !== 0) throw new Error(err.slice(0, 2000));
}

describe("shared cache tells the caller how old its answer is (audit BL1)", () => {
  test("a live answer is stamped now and carries no \"as of\"", async () => {
    await check(`
      const r = await sharedStamped(key(), { ...B, good }, up(5));
      expect(r.value.n).toBe(5);
      expect(staleStamp(Date.now(), r.at, B.freshMs)).toBeNull();
      expect(writes).toBe(1);
    `);
  });
  test("when the network read fails, the 5-minute-old copy is served with its real time", async () => {
    await check(`
      const at = ago(5 * 60_000);
      row = { value: { online: true, n: 7 }, refreshed_at: at };
      const r = await sharedStamped(key(), { ...B, good }, down);
      expect(r.value.n).toBe(7);
      expect(r.at).toBe(Date.parse(at));
      expect(staleStamp(Date.now(), r.at, B.freshMs)).toBe(Date.parse(at));
      expect(writes).toBe(0);
    `);
  });
  test("the same holds when the read throws, and when someone else is refreshing", async () => {
    await check(`
      const at = ago(3 * 60_000);
      row = { value: { online: true, n: 7 }, refreshed_at: at };
      const a = await sharedStamped(key(), { ...B, good }, async () => { throw new Error("down"); });
      expect(a.at).toBe(Date.parse(at));
      claim = false;
      let ran = false;
      const b = await sharedStamped(key(), { ...B, good }, async () => { ran = true; return { online: true, n: 9 }; });
      expect(ran).toBe(false);
      expect(b.value.n).toBe(7);
      expect(b.at).toBe(Date.parse(at));
    `);
  });
  test("a copy older than 15 minutes is never shown: a failed read comes back as unavailable", async () => {
    await check(`
      row = { value: { online: true, n: 7 }, refreshed_at: ago(15 * 60_000 + 1_000) };
      const r = await sharedStamped(key(), { ...B, good }, down);
      expect(r.value.online).toBe(false);
      expect(r.at).toBeNull();
      expect(writes).toBe(0);
    `);
  });
  test("Refresh with the network down shows unavailable rather than the old number", async () => {
    await check(`
      row = { value: { online: true, n: 7 }, refreshed_at: ago(30_000) };
      const r = await sharedStamped(key(), { ...B, good, force: true }, down);
      expect(r.value.online).toBe(false);
      expect(r.at).toBeNull();
    `);
  });
  test("shared() still returns just the value", async () => {
    await check(`
      row = { value: { online: true, n: 7 }, refreshed_at: ago(10_000) };
      expect((await shared(key(), { ...B, good }, up(1))).n).toBe(7);
    `);
  });
});
