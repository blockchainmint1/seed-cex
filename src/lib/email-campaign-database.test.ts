import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import postgres from "postgres";

// Disposable local PostgreSQL only. Never the live connection or real addresses.
// Run with scripts/run-database-suites.sh, or EMAIL_LOCAL_TEST_URL=postgres://nobody@127.0.0.1:55432/seedsemail_test
const url = process.env["EMAIL_LOCAL_TEST_URL"];
if (url && url !== "postgres://nobody@127.0.0.1:55432/seedsemail_test") throw new Error("Email campaign tests require the isolated local database");
const suite = url ? describe : describe.skip;
const sql = url ? postgres(url, { max: 1, onnotice: () => {} }) : null;

const ADMIN = "00000000-0000-4000-8000-0000000000aa";
const campaign = { subject: "Your Seeds PIN was reset", body: "Set a new PIN.", eyebrow: "Account notice", button_label: null, button_url: null, audience: "pin_reset:test", audience_label: "Test", kind: "class", track_links: false, created_by: ADMIN };
const people = (n: number) => Array.from({ length: n }, (_, i) => ({ user_id: null, to_email: `m${String(i).padStart(5, "0")}@members.test`, to_name: null, subject: "Your Seeds PIN was reset" }));
const prepare = (list: unknown[], c: unknown = campaign) => sql!.unsafe("SELECT public.prepare_email_campaign($1::text::jsonb, $2::text::jsonb) AS id", [JSON.stringify(c), JSON.stringify(list)]).then((r) => r[0]!.id as string);
const saved = async () => {
  const [c] = await sql!.unsafe("SELECT count(*)::int AS n FROM public.email_campaigns");
  const [m] = await sql!.unsafe("SELECT count(*)::int AS n FROM public.email_messages");
  return [c!.n as number, m!.n as number];
};

suite("a send and its list are saved in one transaction on real PostgreSQL (SEEDS-017, migration 0288)", () => {
  beforeAll(async () => {
    await sql!.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    await sql!.unsafe(`DO $roles$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
    END $roles$;`);
    // The real tables from migration 0244 (sends, lines with their checks and unique index, clicks); the rest of that file needs unrelated tables.
    const log = readFileSync("drizzle/migrations/0244_email_communication_log.sql", "utf8");
    await sql!.unsafe(log.slice(0, log.indexOf("CREATE TABLE public.email_subscribers")));
    await sql!.unsafe(readFileSync("drizzle/migrations/0288_prepare_email_campaign.sql", "utf8"));
  });
  afterAll(async () => { await sql?.end(); });

  for (const n of [1, 500, 501, 1001]) {
    test(`${n} recipients: one send and ${n} waiting lines`, async () => {
      await sql!.unsafe("TRUNCATE public.email_link_clicks, public.email_messages, public.email_campaigns");
      const id = await prepare(people(n));
      const rows = await sql!.unsafe("SELECT status, count(*)::int AS n, count(DISTINCT to_email)::int AS addresses, bool_and(sent_by = $2) AS by_admin, bool_and(template = 'announcement') AS t FROM public.email_messages WHERE campaign_id = $1 GROUP BY status", [id, ADMIN]);
      expect(rows.map((r) => ({ ...r }))).toEqual([{ status: "queued", n, addresses: n, by_admin: true, t: true }]);
      expect(await saved()).toEqual([1, n]);
      const [c] = await sql!.unsafe("SELECT subject, audience, kind, track_links, created_by FROM public.email_campaigns WHERE id = $1", [id]);
      expect({ ...c }).toEqual({ subject: campaign.subject, audience: campaign.audience, kind: "class", track_links: false, created_by: ADMIN });
    });
  }

  test("a bad row late in the list (row 501 of 600) saves nothing: no send, and none of the first 500", async () => {
    await sql!.unsafe("TRUNCATE public.email_link_clicks, public.email_messages, public.email_campaigns");
    const list = people(600);
    list[500] = { ...list[500]!, to_email: "UPPER@members.test" }; // refused by the table's own check
    await expect(prepare(list)).rejects.toThrow(/check constraint/);
    expect(await saved()).toEqual([0, 0]);
  });

  test("the same address twice, a row with no subject, or an empty list: nothing is saved", async () => {
    const twice = people(700); twice[650] = { ...twice[650]!, to_email: twice[3]!.to_email };
    await expect(prepare(twice)).rejects.toThrow(/duplicate key/);
    const blank = people(20) as { subject: string | null }[]; blank[19]!.subject = null;
    await expect(prepare(blank)).rejects.toThrow(/null value/);
    await expect(prepare([])).rejects.toThrow(/at least one recipient/);
    await expect(prepare(people(3), { ...campaign, kind: "other" })).rejects.toThrow(/check constraint/);
    expect(await saved()).toEqual([0, 0]);
  });

  test("a save cut off part-way (the statement is cancelled) leaves nothing behind", async () => {
    await sql!.unsafe("SET statement_timeout = '1ms'");
    let error = "";
    try { await prepare(people(5000)); } catch (e) { error = (e as Error).message; }
    await sql!.unsafe("SET statement_timeout = 0");
    expect(error).toMatch(/statement timeout/);
    expect(await saved()).toEqual([0, 0]);
    // The same list then saves whole.
    await prepare(people(5000));
    expect(await saved()).toEqual([1, 5000]);
  });

  test("only the server role may run it", async () => {
    const can = (role: string) => sql!.unsafe("SELECT has_function_privilege($1,'public.prepare_email_campaign(jsonb, jsonb)','EXECUTE') AS ok", [role]).then((r) => r[0]!.ok as boolean);
    expect([await can("service_role"), await can("authenticated"), await can("anon")]).toEqual([true, false, false]);
  });
});
