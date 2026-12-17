import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import postgres from "postgres";

// Dedicated disposable database only: never the app's Cloud connection or other race fixtures.
const url = process.env["COIN_LOCAL_TEST_URL"];
if (url && url !== "postgres://nobody@127.0.0.1:55432/seedscoin_test") throw new Error("Coin tests require the isolated local database");
const suite = url ? describe : describe.skip;
const sql = url ? postgres(url, { max: 2 }) : null;
suite("coin waitlist installed database rules", () => {
  beforeAll(async () => {
    await sql!.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role");
    await sql!.unsafe(readFileSync("drizzle/migrations/0253_seeds_coin_waitlist.sql", "utf8"));
  });
  afterEach(async () => { await sql!.unsafe("TRUNCATE public.seeds_coin_waitlist"); });
  afterAll(async () => { await sql?.end(); });
  test("concurrent signups save only one row and the exact consent", async () => {
    await Promise.all([sql!.unsafe("SELECT public.join_seeds_coin_waitlist('coin@example.com')"), sql!.unsafe("SELECT public.join_seeds_coin_waitlist('coin@example.com')")]);
    const rows = await sql!.unsafe("SELECT email, consent_text FROM public.seeds_coin_waitlist");
    expect(rows.length).toBe(1);
    expect(rows[0]!.consent_text).toBe("Email me about SEEDS coin pre-orders. This is not an order or payment.");
  });
  test("another signup never undoes an unsubscribe or changes first consent", async () => {
    await sql!.unsafe("SELECT public.join_seeds_coin_waitlist('coin@example.com'); UPDATE public.seeds_coin_waitlist SET unsubscribed_at='2026-12-17T01:00:00Z'; SELECT public.join_seeds_coin_waitlist('coin@example.com')");
    const rows = await sql!.unsafe("SELECT unsubscribed_at IS NOT NULL AS stopped, count(*) OVER () AS total FROM public.seeds_coin_waitlist");
    expect(rows[0]!.stopped).toBe(true);
    expect(Number(rows[0]!.total)).toBe(1);
  });
  test("visitors and ordinary members cannot read or join directly", async () => {
    for (const role of ["anon", "authenticated"]) {
      for (const statement of ["SELECT * FROM public.seeds_coin_waitlist", "SELECT public.join_seeds_coin_waitlist('coin@example.com')"]) {
        await expect(sql!.begin(async (tx) => { await tx.unsafe(`SET LOCAL ROLE ${role}`); await tx.unsafe(statement); })).rejects.toThrow();
      }
    }
  });
  test("invalid email is refused by the installed function", async () => {
    await expect(sql!.unsafe("SELECT public.join_seeds_coin_waitlist('not-an-email')")).rejects.toThrow("Invalid email");
  });
});