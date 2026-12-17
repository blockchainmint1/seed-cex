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
    await sql!.unsafe(readFileSync("drizzle/migrations/0254_coin_waitlist_email_confirmation.sql", "utf8"));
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
      for (const statement of ["SELECT * FROM public.seeds_coin_waitlist", "SELECT public.join_seeds_coin_waitlist('coin@example.com')", "SELECT public.claim_coin_confirmation('coin@example.com', repeat('a',64))", "SELECT public.confirm_coin_waitlist(repeat('a',64))"]) {
        await expect(sql!.begin(async (tx) => { await tx.unsafe(`SET LOCAL ROLE ${role}`); await tx.unsafe(statement); })).rejects.toThrow();
      }
    }
  });
  test("invalid email is refused by the installed function", async () => {
    await expect(sql!.unsafe("SELECT public.join_seeds_coin_waitlist('not-an-email')")).rejects.toThrow("Invalid email");
  });
  test("only one concurrent request claims an email; duplicate within 24h does not rotate token", async () => {
    const calls = await Promise.all([sql!.unsafe("SELECT public.claim_coin_confirmation('coin@example.com',repeat('a',64)) AS id"), sql!.unsafe("SELECT public.claim_coin_confirmation('coin@example.com',repeat('b',64)) AS id")]);
    expect(calls.filter(r => r[0]!.id !== null).length).toBe(1);
    const row = (await sql!.unsafe("SELECT * FROM public.seeds_coin_waitlist"))[0]!;
    expect(row.confirmed_at).toBeNull();
    expect(await sql!.unsafe("SELECT public.claim_coin_confirmation('coin@example.com',repeat('c',64)) AS id").then(r=>r[0]!.id)).toBeNull();
    expect((await sql!.unsafe("SELECT confirmation_hash FROM public.seeds_coin_waitlist"))[0]!.confirmation_hash).toBe(row.confirmation_hash);
  });
  test("confirmation is single use and confirmed rows receive no further confirmation", async () => {
    await sql!.unsafe("SELECT public.claim_coin_confirmation('coin@example.com',repeat('a',64))");
    expect((await sql!.unsafe("SELECT public.confirm_coin_waitlist(repeat('a',64)) AS ok"))[0]!.ok).toBe(true);
    expect((await sql!.unsafe("SELECT public.confirm_coin_waitlist(repeat('a',64)) AS ok"))[0]!.ok).toBe(false);
    const row=(await sql!.unsafe("SELECT * FROM public.seeds_coin_waitlist"))[0]!;
    expect(row.confirmed_at).not.toBeNull(); expect(row.confirmation_hash).toBeNull();
    expect((await sql!.unsafe("SELECT public.claim_coin_confirmation('coin@example.com',repeat('b',64)) AS id"))[0]!.id).toBeNull();
  });
  test("expired and altered tokens cannot confirm; a new request after cooldown replaces the old one", async () => {
    await sql!.unsafe("SELECT public.claim_coin_confirmation('coin@example.com',repeat('a',64)); UPDATE public.seeds_coin_waitlist SET confirmation_expires_at=now()-interval '1 second',confirmation_requested_at=now()-interval '25 hours'");
    for(const token of ['a','b']) expect((await sql!.unsafe(`SELECT public.confirm_coin_waitlist(repeat('${token}',64)) AS ok`))[0]!.ok).toBe(false);
    expect((await sql!.unsafe("SELECT public.claim_coin_confirmation('coin@example.com',repeat('b',64)) AS id"))[0]!.id).not.toBeNull();
    expect((await sql!.unsafe("SELECT public.confirm_coin_waitlist(repeat('a',64)) AS ok"))[0]!.ok).toBe(false);
    expect((await sql!.unsafe("SELECT public.confirm_coin_waitlist(repeat('b',64)) AS ok"))[0]!.ok).toBe(true);
  });
  test("confirmation and new signup never undo unsubscribe, including a previously issued token", async () => {
    await sql!.unsafe("SELECT public.claim_coin_confirmation('coin@example.com',repeat('a',64)); UPDATE public.seeds_coin_waitlist SET unsubscribed_at=now()");
    expect((await sql!.unsafe("SELECT public.confirm_coin_waitlist(repeat('a',64)) AS ok"))[0]!.ok).toBe(false);
    expect((await sql!.unsafe("SELECT public.claim_coin_confirmation('coin@example.com',repeat('b',64)) AS id"))[0]!.id).toBeNull();
    expect((await sql!.unsafe("SELECT confirmed_at FROM public.seeds_coin_waitlist"))[0]!.confirmed_at).toBeNull();
  });

});