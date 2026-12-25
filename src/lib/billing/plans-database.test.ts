import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import postgres from "postgres";

// Dedicated disposable database only: never the app's Cloud connection or member records.
const url = process.env["PLAN_LOCAL_TEST_URL"];
if (url && url !== "postgres://nobody@127.0.0.1:55432/seedsplan_test") throw new Error("Plan tests require the isolated local database");
const suite = url ? describe : describe.skip;
const sql = url ? postgres(url, { max: 4, onnotice: () => {} }) : null;
const U = "11111111-1111-4111-8111-111111111111";
const T0 = "2027-01-10T00:00:00Z";

async function checkout(plan: string, term: string, invoice: string, amount = 9) {
  const r = await sql!.unsafe(`INSERT INTO public.plan_invoices (user_id, plan, term, amount_usd, invoice_id) VALUES ('${U}', '${plan}', '${term}', ${amount}, '${invoice}') RETURNING id`);
  return r[0]!.id as string;
}
const confirm = async (id: string, invoice: string, at = T0) =>
  (await sql!.unsafe(`SELECT result, paid_until FROM public.confirm_plan_payment('${id}', '${invoice}', 'base', 'USDC', '${at}')`))[0]! as { result: string; paid_until: Date | null };
const held = async () => (await sql!.unsafe(`SELECT plan, term, paid_until, reminder_stage FROM public.member_plans WHERE user_id = '${U}'`))[0] as { plan: string; term: string; paid_until: Date; reminder_stage: number } | undefined;

suite("member plans installed database rules", () => {
  beforeAll(async () => {
    await sql!.unsafe("DROP SCHEMA IF EXISTS auth CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public; CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid PRIMARY KEY); GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role");
    await sql!.unsafe(readFileSync("drizzle/migrations/0255_member_plans_billing.sql", "utf8"));
    await sql!.unsafe(readFileSync("drizzle/migrations/0258_plans_starter_pro_13_months.sql", "utf8"));
    // 0285 only pins the calendar on two functions; the second one (0262) isn't part of this fixture.
    await sql!.unsafe(readFileSync("drizzle/migrations/0285_plan_periods_utc_calendar.sql", "utf8").split("\n").filter((l) => !l.includes("claim_miner_pro_month")).join("\n"));
    await sql!.unsafe(`INSERT INTO auth.users VALUES ('${U}')`);
  });
  beforeEach(async () => { await sql!.unsafe("TRUNCATE public.member_plans, public.plan_invoices"); });

  test("a month paid starts today and ends one month later", async () => {
    const id = await checkout("plus", "month", "inv_a");
    const r = await confirm(id, "inv_a");
    expect(r.result).toBe("confirmed");
    expect(new Date(r.paid_until!).toISOString()).toBe("2027-02-10T00:00:00.000Z");
    expect((await held())!.plan).toBe("plus");
  });

  test("a year paid ends one year later", async () => {
    const id = await checkout("pro", "year", "inv_y", 490);
    expect(new Date((await confirm(id, "inv_y")).paid_until!).toISOString()).toBe("2028-01-10T00:00:00.000Z");
  });

  test("the same payment confirmed twice, even at once, adds one period", async () => {
    const id = await checkout("plus", "month", "inv_b");
    const out = await Promise.all([confirm(id, "inv_b"), confirm(id, "inv_b"), confirm(id, "inv_b")]);
    expect(out.filter((o) => o.result === "confirmed").length).toBe(1);
    expect(out.filter((o) => o.result === "noop").length).toBe(2);
    expect(new Date((await held())!.paid_until).toISOString()).toBe("2027-02-10T00:00:00.000Z");
  });

  test("a different invoice id never confirms the row", async () => {
    const id = await checkout("plus", "month", "inv_c");
    expect((await confirm(id, "inv_other")).result).toBe("mismatch");
    expect(await held()).toBeUndefined();
  });

  test("renewing the same plan early adds time to the end and resets reminders", async () => {
    await confirm(await checkout("plus", "month", "inv_d"), "inv_d");
    await sql!.unsafe("UPDATE public.member_plans SET reminder_stage = 2");
    const r = await confirm(await checkout("plus", "month", "inv_e"), "inv_e", "2027-02-05T00:00:00Z");
    expect(new Date(r.paid_until!).toISOString()).toBe("2027-03-10T00:00:00.000Z");
    expect((await held())!.reminder_stage).toBe(0);
  });

  test("renewing after it ran out starts from the payment date", async () => {
    await confirm(await checkout("plus", "month", "inv_f"), "inv_f");
    const r = await confirm(await checkout("plus", "month", "inv_g"), "inv_g", "2027-03-01T00:00:00Z");
    expect(new Date(r.paid_until!).toISOString()).toBe("2027-04-01T00:00:00.000Z");
  });

  test("a yearly checkout from the new version covers 13 months; a Starter row is accepted", async () => {
    const r0 = await sql!.unsafe(`INSERT INTO public.plan_invoices (user_id, plan, term, amount_usd, invoice_id, months) VALUES ('${U}', 'starter', 'year', 108, 'inv_y', 13) RETURNING id`);
    const r = await confirm(r0[0]!.id as string, "inv_y");
    expect(r.result).toBe("confirmed");
    expect(new Date(r.paid_until!).toISOString()).toBe("2028-02-10T00:00:00.000Z");
    expect((await held())!.plan).toBe("starter");
  });

  test("upgrading to Pro starts Pro today", async () => {
    await confirm(await checkout("plus", "year", "inv_h", 90), "inv_h");
    const r = await confirm(await checkout("pro", "month", "inv_i", 49), "inv_i", "2027-01-20T00:00:00Z");
    expect(r.result).toBe("confirmed");
    const h = await held();
    expect(h!.plan).toBe("pro");
    expect(new Date(h!.paid_until).toISOString()).toBe("2027-02-20T00:00:00.000Z");
  });

  test("a Plus payment while Pro is paid up changes nothing and is flagged", async () => {
    await confirm(await checkout("pro", "year", "inv_j", 490), "inv_j");
    const id = await checkout("plus", "month", "inv_k");
    expect((await confirm(id, "inv_k", "2027-01-20T00:00:00Z")).result).toBe("extra");
    const h = await held();
    expect(h!.plan).toBe("pro");
    expect(new Date(h!.paid_until).toISOString()).toBe("2028-01-10T00:00:00.000Z");
    expect((await sql!.unsafe(`SELECT status FROM public.plan_invoices WHERE id = '${id}'`))[0]!.status).toBe("extra");
  });

  test("each reminder stage is claimed once and only for the current paid-until date", async () => {
    await confirm(await checkout("plus", "month", "inv_l"), "inv_l");
    const until = "2027-02-10T00:00:00Z";
    const claim = async (stage: number, pu = until) => (await sql!.unsafe(`SELECT public.claim_plan_reminder('${U}', '${pu}', ${stage}::smallint) AS ok`))[0]!.ok as boolean;
    const both = await Promise.all([claim(1), claim(1)]);
    expect(both.filter(Boolean).length).toBe(1);
    expect(await claim(1)).toBe(false);
    expect(await claim(2)).toBe(true);
    expect(await claim(3, "2027-03-10T00:00:00Z")).toBe(false);
  });

  test("visitors and ordinary members cannot read, write or confirm", async () => {
    const id = await checkout("plus", "month", "inv_m");
    for (const role of ["anon", "authenticated"]) {
      for (const statement of [
        "SELECT * FROM public.member_plans", "SELECT * FROM public.plan_invoices",
        `INSERT INTO public.member_plans (user_id, plan, term, paid_until) VALUES ('${U}', 'pro', 'year', now() + interval '10 years')`,
        `SELECT public.confirm_plan_payment('${id}', 'inv_m', '', '')`,
        `SELECT public.claim_plan_reminder('${U}', now(), 1::smallint)`,
      ]) {
        await expect(sql!.begin(async (tx) => { await tx.unsafe(`SET LOCAL ROLE ${role}`); await tx.unsafe(statement); })).rejects.toThrow();
      }
    }
  });
});

// SEEDS-008: the same payments in three session time zones, one of them with daylight saving.
suite("plan periods follow the UTC calendar in every session time zone", () => {
  beforeEach(async () => { await sql!.unsafe("TRUNCATE public.member_plans, public.plan_invoices"); });
  const inZone = async (zone: string, id: string, invoice: string, at: string) =>
    sql!.begin(async (tx) => {
      await tx.unsafe(`SET LOCAL TIME ZONE '${zone}'`);
      const r = await tx.unsafe(`SELECT result, to_char(paid_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS".000Z"') AS until FROM public.confirm_plan_payment('${id}', '${invoice}', 'base', 'USDC', '${at}')`);
      return `${String(r[0]!.result)} ${String(r[0]!.until)}`;
    });
  const cases: [string, string, string, string, string][] = [
    ["renewal after it ran out", "plus", "month", "2027-03-01T00:00:00Z", "2027-04-01T00:00:00.000Z"],
    ["end of month", "plus", "month", "2027-01-31T00:00:00Z", "2027-02-28T00:00:00.000Z"],
    ["leap year", "plus", "month", "2028-01-31T12:30:00Z", "2028-02-29T12:30:00.000Z"],
    ["across the spring clock change", "plus", "month", "2027-03-10T03:00:00Z", "2027-04-10T03:00:00.000Z"],
    ["a year, counted as 13 months", "pro", "year", "2027-03-01T00:00:00Z", "2028-04-01T00:00:00.000Z"],
  ];
  for (const zone of ["UTC", "America/Montevideo", "America/New_York"]) {
    for (const [name, plan, term, at, want] of cases) {
      test(`${zone}: ${name}`, async () => {
        const inv = `inv_tz_${zone.length}_${name.length}_${at.length}`;
        const r = await sql!.unsafe(`INSERT INTO public.plan_invoices (user_id, plan, term, amount_usd, invoice_id${term === "year" ? ", months" : ""}) VALUES ('${U}', '${plan}', '${term}', 9, '${inv}'${term === "year" ? ", 13" : ""}) RETURNING id`);
        expect(await inZone(zone, r[0]!.id as string, inv, at)).toBe(`confirmed ${want}`);
      });
    }
    test(`${zone}: an early renewal adds a month to the end it already had`, async () => {
      const a = await checkout("plus", "month", "inv_tz_a");
      expect(await inZone(zone, a, "inv_tz_a", "2027-01-31T00:00:00Z")).toBe("confirmed 2027-02-28T00:00:00.000Z");
      const b = await checkout("plus", "month", "inv_tz_b");
      expect(await inZone(zone, b, "inv_tz_b", "2027-02-05T00:00:00Z")).toBe("confirmed 2027-03-28T00:00:00.000Z");
    });
  }
});

afterAll(async () => { await sql?.end(); });
