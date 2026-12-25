import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { totalsFromDatabase, tradeTotals } from "./admin-accounts";

// Disposable local PostgreSQL only. Never the live connection or member rows.
// Run with scripts/run-database-suites.sh, or ADMIN_TOTALS_LOCAL_TEST_URL=postgres://nobody@127.0.0.1:55432/seedsadmin_test
const url = process.env["ADMIN_TOTALS_LOCAL_TEST_URL"];
if (url && url !== "postgres://nobody@127.0.0.1:55432/seedsadmin_test") throw new Error("Admin totals tests require the isolated local database");
const suite = url ? describe : describe.skip;
const sql = url ? postgres(url, { max: 1, onnotice: () => {} }) : null;

const SINCE = "2026-12-24T12:00:00.000Z";
const STATUSES = ["matched", "maker_funded", "taker_funded", "both_funded", "released", "settled", "disputed", "arbitrated", "timed_out", "refunded"];
const totals = async (since = SINCE) => totalsFromDatabase((await sql!.unsafe("SELECT * FROM public.admin_trade_totals($1)", [since]))[0] as never);
const rowsForRule = async () => (await sql!.unsafe("SELECT status::text AS status, price::float8 AS price, amount::float8 AS amount, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS created_at FROM public.trades"))
  .map((r) => ({ status: r.status as string, price: r.price as number, amount: r.amount as number, created_at: r.created_at as string }));

suite("admin overview totals on real PostgreSQL (SEEDS-007, migration 0287)", () => {
  beforeAll(async () => {
    await sql!.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    await sql!.unsafe(`DO $roles$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
    END $roles$;
    CREATE TYPE public.trade_status AS ENUM (${STATUSES.map((s) => `'${s}'`).join(",")});
    CREATE TABLE public.trades (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status public.trade_status NOT NULL, price numeric NOT NULL, amount numeric NOT NULL, created_at timestamptz NOT NULL);`);
    await sql!.unsafe(readFileSync("drizzle/migrations/0287_admin_trade_totals.sql", "utf8"));
  });
  afterAll(async () => { await sql?.end(); });

  test("no trades: every total is zero, not null", async () => {
    expect(await totals()).toEqual({ openTrades: 0, tradesAll: 0, trades24h: 0, tradedQuoteValueAll: 0, tradedQuoteValue24h: 0 });
  });

  test("one of every status on each side of the 24-hour line matches the app's rule", async () => {
    for (const [i, status] of STATUSES.entries()) {
      await sql!.unsafe("INSERT INTO public.trades(status, price, amount, created_at) VALUES ($1, $2, $3, $4), ($1, $2, $3, $5)",
        [status, i + 1, 2, "2026-12-24T12:00:00.000Z", "2026-12-24T11:59:59.999999Z"]);
    }
    const db = await totals();
    expect(db).toEqual(tradeTotals(await rowsForRule(), SINCE));
    // Five statuses are open; timed out and refunded never traded; the line itself counts as inside.
    expect(db).toMatchObject({ openTrades: 10, tradesAll: 16, trades24h: 8 });
  });

  test("250,001 trades: an exact count and value with no ceiling, and an old open trade is still counted", async () => {
    await sql!.unsafe("TRUNCATE public.trades");
    await sql!.unsafe(`INSERT INTO public.trades(status, price, amount, created_at)
      SELECT 'settled', 2, 1, CASE WHEN g <= 7 THEN timestamptz '2026-12-25T00:00:00Z' ELSE timestamptz '2026-06-01T00:00:00Z' END FROM generate_series(1, 250001) g`);
    await sql!.unsafe("INSERT INTO public.trades(status, price, amount, created_at) VALUES ('both_funded', 5, 1, '2026-01-01T00:00:00Z'), ('timed_out', 9, 9, '2026-12-25T00:00:00Z')");
    expect(await totals()).toEqual({ openTrades: 1, tradesAll: 250002, trades24h: 7, tradedQuoteValueAll: 500007, tradedQuoteValue24h: 14 });
  });

  test("values are added exactly, not as rounded floating-point numbers", async () => {
    await sql!.unsafe("TRUNCATE public.trades");
    await sql!.unsafe("INSERT INTO public.trades(status, price, amount, created_at) SELECT 'settled', 0.1, 0.1, '2026-12-25T00:00:00Z' FROM generate_series(1, 1000)");
    const exact = (await sql!.unsafe("SELECT traded_quote_value_all::text AS v FROM public.admin_trade_totals($1)", [SINCE]))[0]!.v;
    expect(exact).toBe("10.00");
  });

  test("only the server role may run it", async () => {
    const can = (role: string) => sql!.unsafe("SELECT has_function_privilege($1,'public.admin_trade_totals(timestamptz)','EXECUTE') AS ok", [role]).then((r) => r[0]!.ok as boolean);
    expect([await can("service_role"), await can("authenticated"), await can("anon")]).toEqual([true, false, false]);
  });
});
