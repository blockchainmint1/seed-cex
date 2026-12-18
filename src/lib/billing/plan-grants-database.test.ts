import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import postgres from "postgres";

// Dedicated disposable database only: never the app's Cloud connection or member records.
const url = process.env["PLAN_LOCAL_TEST_URL"];
if (url && url !== "postgres://nobody@127.0.0.1:55432/seedsplan_test") throw new Error("Plan tests require the isolated local database");
const suite = url ? describe : describe.skip;
const sql = url ? postgres(url, { max: 4, onnotice: () => {} }) : null;
const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const U = "11111111-1111-4111-8111-111111111111";
const CLOSED = "22222222-2222-4222-8222-222222222222";
const NOW = "2026-12-17T12:00:00Z";

const give = async (plan: string, until: string, o: { actor?: string; user?: string; note?: string; at?: string } = {}) =>
  (await sql!.unsafe(`SELECT public.admin_grant_plan('${o.actor ?? ADMIN}', '${o.user ?? U}', '${plan}', '${until}', ${o.note ? `'${o.note}'` : "NULL"}, '${o.at ?? NOW}') AS r`))[0]!["r"] as string;
const end = async (at = NOW, actor = ADMIN) => (await sql!.unsafe(`SELECT public.admin_end_plan_grant('${actor}', '${U}', '${at}') AS r`))[0]!["r"] as string;
const held = async () => (await sql!.unsafe(`SELECT plan, paid_until FROM public.member_plans WHERE user_id = '${U}'`))[0] as { plan: string; paid_until: Date } | undefined;
const paid = (plan: string, until: string) => sql!.unsafe(`INSERT INTO public.member_plans (user_id, plan, term, paid_until) VALUES ('${U}', '${plan}', 'month', '${until}')`);
const events = async () => (await sql!.unsafe("SELECT action, plan, note FROM public.plan_grant_events ORDER BY created_at, action DESC")) as unknown as { action: string; plan: string; note: string | null }[];

suite("free plans installed database rules", () => {
  beforeAll(async () => {
    await sql!.unsafe("DROP SCHEMA IF EXISTS auth CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public; CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid PRIMARY KEY); GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role");
    // Only the columns the functions read from the app's own tables.
    await sql!.unsafe("CREATE TABLE public.profiles (id uuid PRIMARY KEY, closed_at timestamptz, hm_member_id uuid); CREATE TABLE public.user_roles (user_id uuid, role text)");
    for (const f of ["0255_member_plans_billing", "0258_plans_starter_pro_13_months", "0259_admin_plan_grants", "0261_cap_admin_plan_grants_13_months", "0262_member_started_miner_month"]) {
      await sql!.unsafe(readFileSync(`drizzle/migrations/${f}.sql`, "utf8"));
    }
    await sql!.unsafe(`INSERT INTO auth.users VALUES ('${U}'), ('${ADMIN}'), ('${CLOSED}')`);
    await sql!.unsafe(`INSERT INTO public.profiles VALUES ('${U}', NULL, '${U}'), ('${ADMIN}', NULL, '${ADMIN}'), ('${CLOSED}', now(), '${CLOSED}')`);
    await sql!.unsafe(`INSERT INTO public.user_roles VALUES ('${ADMIN}', 'admin'), ('${CLOSED}', 'admin')`);
  });
  beforeEach(async () => { await sql!.unsafe("ALTER TABLE public.plan_grant_events DISABLE TRIGGER USER; TRUNCATE public.member_plans, public.plan_invoices, public.plan_grant_events; ALTER TABLE public.plan_grant_events ENABLE TRIGGER USER"); });
  afterAll(async () => { await sql?.end(); });

  test("an admin gives a Free member Pro until the chosen date, and it is recorded", async () => {
    expect(await give("pro", "2027-01-17T12:00:00Z", { note: "founding seller" })).toBe("ok");
    const h = await held();
    expect(h!.plan).toBe("pro");
    expect(new Date(h!.paid_until).toISOString()).toBe("2027-01-17T12:00:00.000Z");
    expect(await events()).toEqual([{ action: "grant", plan: "pro", note: "founding seller" }]);
  });

  test("only an admin of an open account can give or end a plan", async () => {
    expect(await give("pro", "2027-01-17T12:00:00Z", { actor: U })).toBe("not_admin");
    expect(await give("pro", "2027-01-17T12:00:00Z", { actor: CLOSED })).toBe("not_admin");
    expect(await held()).toBeUndefined();
    await give("pro", "2027-01-17T12:00:00Z");
    expect(await end(NOW, U)).toBe("not_admin");
    expect((await held())!.plan).toBe("pro");
  });

  test("bad plans, bad dates and closed accounts are refused", async () => {
    expect(await give("gold", "2027-01-17T12:00:00Z")).toBe("bad_plan");
    expect(await give("plus", "2027-01-17T12:00:00Z")).toBe("bad_plan");
    expect(await give("pro", "2026-12-17T11:00:00Z")).toBe("bad_date");
    expect(await give("pro", "2037-01-01T00:00:00Z")).toBe("bad_date");
    expect(await give("pro", "2027-01-17T12:00:00Z", { user: CLOSED })).toBe("no_member");
    expect(await events()).toEqual([]);
  });

  test("13 months is allowed, one instant beyond it is refused without changing access", async () => {
    expect(await give("pro", "2028-01-17T12:00:00.001Z")).toBe("bad_date");
    expect(await held()).toBeUndefined();
    expect(await events()).toEqual([]);
    expect(await give("pro", "2028-01-17T12:00:00Z")).toBe("ok");
    expect(new Date((await held())!.paid_until).toISOString()).toBe("2028-01-17T12:00:00.000Z");
  });

  test("the 13-month cap handles month-end and preserves existing longer paid time", async () => {
    expect(await give("pro", "2028-02-29T12:00:00.001Z", { at: "2027-01-31T12:00:00Z" })).toBe("bad_date");
    expect(await give("pro", "2028-02-29T12:00:00Z", { at: "2027-01-31T12:00:00Z" })).toBe("ok");
    expect(await give("pro", "2028-01-17T12:00:00Z")).toBe("already_longer");
    expect(new Date((await held())!.paid_until).toISOString()).toBe("2028-02-29T12:00:00.000Z");
  });

  test("a gift never takes away what a member already has", async () => {
    await paid("pro", "2027-06-01T00:00:00Z");
    expect(await give("starter", "2028-01-01T00:00:00Z")).toBe("higher_plan");
    expect(await give("pro", "2027-01-17T12:00:00Z")).toBe("already_longer");
    expect(new Date((await held())!.paid_until).toISOString()).toBe("2027-06-01T00:00:00.000Z");
    await sql!.unsafe("UPDATE public.member_plans SET plan = 'starter'");
    expect(await give("pro", "2027-01-17T12:00:00Z")).toBe("would_cut_short");
    expect((await held())!.plan).toBe("starter");
    expect(await give("pro", "2027-07-01T00:00:00Z")).toBe("ok");
  });

  test("ending a gift puts back the paid plan the member had", async () => {
    await paid("starter", "2027-06-01T00:00:00Z");
    await give("pro", "2027-07-01T00:00:00Z");
    expect(await end("2027-01-01T00:00:00Z")).toBe("ok");
    const h = await held();
    expect(h!.plan).toBe("starter");
    expect(new Date(h!.paid_until).toISOString()).toBe("2027-06-01T00:00:00.000Z");
  });

  test("ending a gift for a Free member returns them to Free, once", async () => {
    await give("pro", "2027-01-17T12:00:00Z");
    expect(await end("2026-12-20T00:00:00Z")).toBe("ok");
    expect(await held()).toBeUndefined();
    expect(await end("2026-12-21T00:00:00Z")).toBe("not_free");
    expect((await events()).map((e) => e.action)).toEqual(["grant", "end"]);
  });

  test("a gift can't be ended once a payment has added time, or for a paid plan", async () => {
    await paid("pro", "2027-06-01T00:00:00Z");
    expect(await end()).toBe("not_free");
    await sql!.unsafe("TRUNCATE public.member_plans");
    await give("pro", "2027-01-17T12:00:00Z");
    const id = (await sql!.unsafe(`INSERT INTO public.plan_invoices (user_id, plan, term, amount_usd, invoice_id, months) VALUES ('${U}', 'pro', 'month', 99, 'inv_g', 1) RETURNING id`))[0]!["id"] as string;
    const r = (await sql!.unsafe(`SELECT result, paid_until FROM public.confirm_plan_payment('${id}', 'inv_g', 'base', 'USDC', '2026-12-20T00:00:00Z')`))[0]!;
    expect(r["result"]).toBe("confirmed");
    // the paid month is added after the free time, not instead of it
    expect(new Date(r["paid_until"] as string).toISOString()).toBe("2027-02-17T12:00:00.000Z");
    expect(await end("2026-12-21T00:00:00Z")).toBe("not_free");
    expect((await held())!.plan).toBe("pro");
  });

  test("a member starts exactly one month now; repeated and concurrent clicks add nothing", async () => {
    const results = await Promise.all([1, 2, 3].map(() => sql!.unsafe(`SELECT public.claim_miner_pro_month('${U}') AS r`)));
    expect(results.map((r) => r[0]!["r"]).sort()).toEqual(["already_used", "already_used", "ok"]);
    const rows = await sql!.unsafe(`SELECT paid_until = created_at + interval '1 month' AS exact FROM public.plan_grant_events WHERE user_id = '${U}'`);
    expect(rows.length).toBe(1);
    expect(rows[0]!["exact"]).toBe(true);
    expect((await held())!.plan).toBe("pro");
  });

  test("a prior miner grant uses up the one-time gift even after it ends", async () => {
    await give("pro", "2027-01-17T12:00:00Z", { note: "Miner gift: 100+ MH/s, one free month of Pro" });
    expect((await sql!.unsafe(`SELECT public.claim_miner_pro_month('${U}') AS r`))[0]!["r"]).toBe("already_used");
    expect((await events()).length).toBe(1);
  });

  test("activation preserves existing paid time including a month-end", async () => {
    await paid("pro", "2030-01-31T12:00:00Z");
    expect((await sql!.unsafe(`SELECT public.claim_miner_pro_month('${U}') AS r`))[0]!["r"]).toBe("ok");
    expect(new Date((await held())!.paid_until).toISOString()).toBe("2030-02-28T12:00:00.000Z");
  });

  test("activation never cuts short Starter and refuses closed or non-HME accounts", async () => {
    expect((await sql!.unsafe(`SELECT public.claim_miner_pro_month('${CLOSED}') AS r`))[0]!["r"]).toBe("no_member");
    await sql!.unsafe(`UPDATE public.profiles SET hm_member_id = NULL WHERE id = '${U}'`);
    expect((await sql!.unsafe(`SELECT public.claim_miner_pro_month('${U}') AS r`))[0]!["r"]).toBe("no_member");
    await sql!.unsafe(`UPDATE public.profiles SET hm_member_id = '${U}' WHERE id = '${U}'`);
    await paid("starter", "2030-06-01T00:00:00Z");
    expect((await sql!.unsafe(`SELECT public.claim_miner_pro_month('${U}') AS r`))[0]!["r"]).toBe("ok");
    expect(new Date((await held())!.paid_until).toISOString()).toBe("2030-07-01T00:00:00.000Z");
    expect((await held())!.plan).toBe("pro");
  });

  test("the browser cannot claim a miner month directly", async () => {
    const rows = await sql!.unsafe(`SELECT has_function_privilege('authenticated', 'public.claim_miner_pro_month(uuid)', 'EXECUTE') AS member,
      has_function_privilege('anon', 'public.claim_miner_pro_month(uuid)', 'EXECUTE') AS anon`);
    expect(rows[0]!["member"]).toBe(false);
    expect(rows[0]!["anon"]).toBe(false);
  });

  test("the record can't be edited or deleted, and browsers can't reach any of it", async () => {
    await give("pro", "2027-01-17T12:00:00Z");
    await expect(sql!.unsafe("UPDATE public.plan_grant_events SET note = 'x'")).rejects.toThrow("append-only");
    await expect(sql!.unsafe("DELETE FROM public.plan_grant_events")).rejects.toThrow("append-only");
    const p = (await sql!.unsafe(`SELECT has_table_privilege('authenticated', 'public.plan_grant_events', 'SELECT') AS t, has_table_privilege('anon', 'public.plan_grant_events', 'SELECT') AS a,
      has_function_privilege('authenticated', 'public.admin_grant_plan(uuid, uuid, text, timestamptz, text, timestamptz)', 'EXECUTE') AS g,
      has_function_privilege('anon', 'public.admin_end_plan_grant(uuid, uuid, timestamptz)', 'EXECUTE') AS e`))[0]!;
    expect([p["t"], p["a"], p["g"], p["e"]]).toEqual([false, false, false, false]);
  });
});
