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
const campaign = { subject: "Your Seeds PIN was reset", body: "Set a new PIN.", eyebrow: "Account notice", button_label: null, button_url: null, audience: "everyone", audience_label: "Test", kind: "class", track_links: false, created_by: ADMIN };
const people = (n: number) => Array.from({ length: n }, (_, i) => ({ user_id: null, to_email: `m${String(i).padStart(5, "0")}@members.test`, to_name: null, subject: "Your Seeds PIN was reset" }));
const prepare = (list: unknown[], c: unknown = campaign) => sql!.unsafe("SELECT public.prepare_email_campaign($1::text::jsonb, $2::text::jsonb) AS id", [JSON.stringify(c), JSON.stringify(list)]).then((r) => r[0]!.id as string);
const saved = async () => {
  const [c] = await sql!.unsafe("SELECT count(*)::int AS n FROM public.email_campaigns");
  const [m] = await sql!.unsafe("SELECT count(*)::int AS n FROM public.email_messages");
  return [c!.n as number, m!.n as number];
};

let legacy: Record<string, unknown> | undefined;
let backfilled: Record<string, unknown>[] = [];
const NOTICE = "pin_reset:00000000-0000-4000-8000-000000000001";
const [MEMBER_A, MEMBER_B] = ["00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b"];
const member = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
/** A notice list: every line names its member, as the app sends it. */
const members = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ user_id: member(from + i), to_email: `m${String(from + i).padStart(5, "0")}@members.test`, to_name: null, subject: "Your Seeds PIN was reset" }));
const notice = { ...campaign, audience: NOTICE };
const live = async () => (await sql!.unsafe("SELECT count(*)::int AS n FROM public.email_messages WHERE notice_key = $1 AND status IN ('queued','sending','sent')", [NOTICE]))[0]!.n as number;
const NOTE = "Cut off while sending. Marked as not sent by an admin; it may have gone out.";
const reset = () => sql!.unsafe("TRUNCATE public.email_link_clicks, public.email_messages, public.email_campaigns");
const claim = (id: string, n: number) => sql!.unsafe("SELECT id, status, claimed_at FROM public.claim_email_batch($1, $2)", [id, n]);
const markStale = (id: string) => sql!.unsafe("SELECT public.mark_stale_email_sends($1, $2) AS n", [id, NOTE]).then((r) => r[0]!.n as number);
const byStatus = async (id: string) => Object.fromEntries((await sql!.unsafe("SELECT status, count(*)::int AS n FROM public.email_messages WHERE campaign_id = $1 GROUP BY status", [id])).map((r) => [r.status, r.n]));
/** Moves the pick-up time of this send's "sending" lines into the past. */
const pickedUp = (id: string, ago: string, only = "") => sql!.unsafe(`UPDATE public.email_messages SET claimed_at = clock_timestamp() - interval '${ago}' WHERE campaign_id = $1 AND status = 'sending' ${only}`, [id]);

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
    // A line left "sending" by the version before migration 0289, picked up at an unknown time.
    await sql!.unsafe("INSERT INTO public.email_messages (to_email, template, subject, status, created_at) VALUES ('legacy@members.test', 'announcement', 'x', 'sending', now() - interval '3 days')");
    await sql!.unsafe(readFileSync("drizzle/migrations/0289_email_claim_time.sql", "utf8"));
    [legacy] = await sql!.unsafe("SELECT status, round(extract(epoch FROM clock_timestamp() - claimed_at))::int AS age FROM public.email_messages WHERE to_email = 'legacy@members.test'");
    // Before migration 0290: two sends of one notice that both hold member A (the state audit SEEDS-019 found),
    // and member B whose first line failed and whose second is live.
    const [first, second] = [await prepare(people(1), { ...campaign, audience: NOTICE }), await prepare(people(1), { ...campaign, audience: NOTICE })];
    await sql!.unsafe("UPDATE public.email_campaigns SET created_at = now() - interval '2 minutes' WHERE id = $1", [first]);
    for (const [send, status, at] of [[first, "queued", "2 minutes"], [second, "sending", "1 minute"]]) await sql!.unsafe(`UPDATE public.email_messages SET user_id = $2, status = $3, claimed_at = now(), created_at = now() - interval '${at}' WHERE campaign_id = $1`, [send, MEMBER_A, status]);
    for (const [send, status, at] of [[first, "failed", "2 minutes"], [second, "queued", "1 minute"]]) await sql!.unsafe(`INSERT INTO public.email_messages (campaign_id, user_id, to_email, template, subject, status, created_at) VALUES ($1, $2, 'b@members.test', 'announcement', 'x', $3, now() - interval '${at}')`, [send, MEMBER_B, status]);
    await sql!.unsafe(readFileSync("drizzle/migrations/0290_email_notice_owner.sql", "utf8"));
    backfilled = (await sql!.unsafe("SELECT m.user_id, m.status, m.notice_key, (m.campaign_id = $1) AS first FROM public.email_messages m WHERE m.campaign_id IN ($1, $2) ORDER BY m.user_id, m.created_at", [first, second])).map((r) => ({ ...r }));
  });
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

suite("a line is called cut off 15 minutes after its own pick-up, never by the age of the send (SEEDS-017, migration 0289)", () => {
  test("picking up a batch records when, on exactly the lines handed out", async () => {
    await reset();
    const id = await prepare(people(100));
    const first = await claim(id, 40);
    expect(first.length).toBe(40);
    expect(first.every((r) => r.status === "sending" && Math.abs(Date.now() - new Date(r.claimed_at as string).getTime()) < 30_000)).toBe(true);
    const [left] = await sql!.unsafe("SELECT count(*)::int AS n, count(claimed_at)::int AS timed FROM public.email_messages WHERE campaign_id = $1 AND status = 'queued'", [id]);
    expect({ ...left }).toEqual({ n: 60, timed: 0 });
    const second = await claim(id, 40);
    expect(second.some((r) => first.some((f) => f.id === r.id))).toBe(false);
  });

  for (const [label, age] of [["a send prepared just now", "0 minutes"], ["a send prepared an hour ago and resumed now", "1 hour"]] as const) {
    test(`${label}: at pick-up and at 14:59 nothing is marked; at 15:00 the line is`, async () => {
      await reset();
      const id = await prepare(people(1));
      await sql!.unsafe(`UPDATE public.email_campaigns SET created_at = now() - interval '${age}' WHERE id = $1`, [id]);
      await sql!.unsafe(`UPDATE public.email_messages SET created_at = now() - interval '${age}' WHERE campaign_id = $1`, [id]);
      await claim(id, 40);
      expect([await markStale(id), await byStatus(id)]).toEqual([0, { sending: 1 }]);
      await pickedUp(id, "14 minutes");
      expect([await markStale(id), await byStatus(id)]).toEqual([0, { sending: 1 }]);
      await pickedUp(id, "14 minutes 59 seconds");
      expect([await markStale(id), await byStatus(id)]).toEqual([0, { sending: 1 }]);
      await pickedUp(id, "15 minutes");
      expect([await markStale(id), await byStatus(id)]).toEqual([1, { failed: 1 }]);
      const [line] = await sql!.unsafe("SELECT note FROM public.email_messages WHERE campaign_id = $1", [id]);
      expect(line!.note).toBe(NOTE);
      expect(await markStale(id)).toBe(0);
    });
  }

  test("an old cut-off line and a batch picked up now, in the same hour-old send: only the old line is marked", async () => {
    await reset();
    const id = await prepare(people(5));
    await sql!.unsafe("UPDATE public.email_campaigns SET created_at = now() - interval '1 hour' WHERE id = $1", [id]);
    const [old] = await claim(id, 1);
    await pickedUp(id, "20 minutes");
    await claim(id, 2);
    expect([await markStale(id), await byStatus(id)]).toEqual([1, { failed: 1, sending: 2, queued: 2 }]);
    const [marked] = await sql!.unsafe("SELECT id FROM public.email_messages WHERE campaign_id = $1 AND status = 'failed'", [id]);
    expect(marked!.id).toBe(old!.id);
  });

  test("a line that finished is never touched, and another send's lines are never touched", async () => {
    await reset();
    const [a, b] = [await prepare(people(4)), await prepare(people(4), { ...campaign, audience: "another-list" })];
    await claim(a, 4); await claim(b, 4);
    await pickedUp(a, "40 minutes"); await pickedUp(b, "40 minutes");
    // A concurrent success and a refusal were recorded before the admin pressed the button.
    await sql!.unsafe("UPDATE public.email_messages SET status = 'sent', sent_at = now() WHERE id = (SELECT min(id::text)::uuid FROM public.email_messages WHERE campaign_id = $1)", [a]);
    await sql!.unsafe("UPDATE public.email_messages SET status = 'skipped' WHERE id = (SELECT max(id::text)::uuid FROM public.email_messages WHERE campaign_id = $1)", [a]);
    expect([await markStale(a), await byStatus(a), await byStatus(b)]).toEqual([2, { sent: 1, skipped: 1, failed: 2 }, { sending: 4 }]);
  });

  test("a line left sending by the earlier version starts its 15 minutes when the migration runs", () => {
    expect(legacy!.status).toBe("sending");
    expect(legacy!.age as number).toBeLessThan(60);
  });

  test("a line can't be sending without a pick-up time", async () => {
    await reset();
    const id = await prepare(people(1));
    await expect(sql!.unsafe("UPDATE public.email_messages SET status = 'sending' WHERE campaign_id = $1", [id])).rejects.toThrow(/email_messages_sending_has_claim_time/);
  });

  test("only the server role may run either function", async () => {
    const can = (role: string, fn: string) => sql!.unsafe("SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok", [role, fn]).then((r) => r[0]!.ok as boolean);
    for (const fn of ["public.claim_email_batch(uuid, integer)", "public.mark_stale_email_sends(uuid, text)"]) {
      expect([await can("service_role", fn), await can("authenticated", fn), await can("anon", fn)]).toEqual([true, false, false]);
    }
  });
});

suite("one send owns each member of an account notice (SEEDS-019, migration 0290)", () => {
  const other = url ? postgres(url, { max: 1, onnotice: () => {} }) : null;
  afterAll(async () => { await other?.end(); });
  const prepareOn = (db: NonNullable<typeof sql>, list: unknown[]) => db.unsafe("SELECT public.prepare_email_campaign($1::text::jsonb, $2::text::jsonb) AS id", [JSON.stringify(notice), JSON.stringify(list)]).then((r) => r[0]!.id as string);

  for (const n of [1, 26, 41]) {
    test(`${n} members, two saves at the same moment on two connections: exactly one is saved`, async () => {
      await reset();
      const results = await Promise.allSettled([prepareOn(sql!, members(n)), prepareOn(other!, members(n))]);
      const refused = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
      expect([results.filter((r) => r.status === "fulfilled").length, refused.length]).toEqual([1, 1]);
      expect(String(refused[0]!.reason.message)).toMatch(/duplicate key value violates unique constraint "email_messages_one_live_notice"/);
      expect(refused[0]!.reason.code).toBe("23505");
      expect([await saved(), await live()]).toEqual([[1, n], n]);
    });
  }

  test("a second send is refused whole on any overlap, and nothing of it is saved", async () => {
    await reset();
    await prepare(members(10), notice);
    await expect(prepare(members(26), notice)).rejects.toThrow(/email_messages_one_live_notice/);
    expect(await saved()).toEqual([1, 10]);
    // The other 16 are free.
    await prepare(members(16, 10), notice);
    expect([await saved(), await live()]).toEqual([[2, 26], 26]);
  });

  test("a line that is waiting, sending or sent holds its member; one that failed or was cancelled does not", async () => {
    for (const [status, held] of [["queued", true], ["sending", true], ["sent", true], ["failed", false], ["skipped", false]] as const) {
      await reset();
      const first = await prepare(members(1), notice);
      await sql!.unsafe("UPDATE public.email_messages SET status = $2, claimed_at = now() WHERE campaign_id = $1", [first, status]);
      const again = prepare(members(1), notice);
      if (held) await expect(again).rejects.toThrow(/email_messages_one_live_notice/); else await again;
      expect((await saved())[0]).toBe(held ? 1 : 2);
    }
  });

  test("a failed line can't be put back to sent once a newer send holds that member", async () => {
    await reset();
    const first = await prepare(members(1), notice);
    await sql!.unsafe("UPDATE public.email_messages SET status = 'failed' WHERE campaign_id = $1", [first]);
    await prepare(members(1), notice);
    await expect(sql!.unsafe("UPDATE public.email_messages SET status = 'sent' WHERE campaign_id = $1", [first])).rejects.toThrow(/email_messages_one_live_notice/);
  });

  test("another notice, and emails that are not notices, are not affected", async () => {
    await reset();
    await prepare(members(3), notice);
    await prepare(members(3), { ...campaign, audience: "pin_reset:00000000-0000-4000-8000-000000000002" });
    await prepare(members(3), { ...campaign, audience: "everyone", kind: "news" });
    await prepare(members(3), { ...campaign, audience: "everyone", kind: "news" });
    const rows = await sql!.unsafe("SELECT c.audience, count(*)::int AS n, count(m.notice_key)::int AS stamped FROM public.email_messages m JOIN public.email_campaigns c ON c.id = m.campaign_id GROUP BY c.audience ORDER BY c.audience");
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { audience: "everyone", n: 6, stamped: 0 },
      { audience: NOTICE, n: 3, stamped: 3 },
      { audience: "pin_reset:00000000-0000-4000-8000-000000000002", n: 3, stamped: 3 },
    ]);
  });

  test("a notice line with no member is refused, and nothing is saved", async () => {
    await reset();
    await expect(prepare(people(3), notice)).rejects.toThrow(/needs a member on every line/);
    expect(await saved()).toEqual([0, 0]);
  });

  test("lines saved before the rule: the earliest live line of each member keeps the notice, so the index could be built", () => {
    expect(backfilled).toEqual([
      // Member A was live in both sends: the first send keeps the member.
      { user_id: MEMBER_A, status: "queued", notice_key: NOTICE, first: true },
      { user_id: MEMBER_A, status: "sending", notice_key: null, first: false },
      // Member B failed in the first send and is live in the second: both are stamped, only the live one holds.
      { user_id: MEMBER_B, status: "failed", notice_key: NOTICE, first: true },
      { user_id: MEMBER_B, status: "queued", notice_key: NOTICE, first: false },
    ]);
  });
});

suite("one cut-off line recorded as sent by an admin (SEEDS-020, migration 0290)", () => {
  const record = (campaignId: string, line: string) => sql!.unsafe("SELECT public.record_stale_email_sent($1, $2, 'Cut off while sending. Recorded as sent by an admin.') AS n", [campaignId, line]).then((r) => r[0]!.n as number);
  test("only that line, only when picked up 15 or more minutes ago, and only once", async () => {
    await reset();
    const id = await prepare(people(3));
    const [a, b] = await claim(id, 2);
    expect(await record(id, a!.id as string)).toBe(0);
    await pickedUp(id, "14 minutes 59 seconds");
    expect([await record(id, a!.id as string), await byStatus(id)]).toEqual([0, { sending: 2, queued: 1 }]);
    await pickedUp(id, "15 minutes");
    expect([await record(id, a!.id as string), await byStatus(id)]).toEqual([1, { sent: 1, sending: 1, queued: 1 }]);
    const [line] = await sql!.unsafe("SELECT note, sent_at = claimed_at AS at_pickup FROM public.email_messages WHERE id = $1", [a!.id]);
    expect({ ...line }).toEqual({ note: "Cut off while sending. Recorded as sent by an admin.", at_pickup: true });
    expect(await record(id, a!.id as string)).toBe(0);
    // A waiting line, a line of another send, and a wrong send id change nothing.
    const [waiting] = await sql!.unsafe("SELECT id FROM public.email_messages WHERE campaign_id = $1 AND status = 'queued'", [id]);
    const otherSend = await prepare(people(1), { ...campaign, audience: "other" });
    expect([await record(id, waiting!.id as string), await record(otherSend, b!.id as string), await byStatus(id)]).toEqual([0, 0, { sent: 1, sending: 1, queued: 1 }]);
  });
  test("only the server role may run it", async () => {
    const can = (role: string) => sql!.unsafe("SELECT has_function_privilege($1, 'public.record_stale_email_sent(uuid, uuid, text)', 'EXECUTE') AS ok", [role]).then((r) => r[0]!.ok as boolean);
    expect([await can("service_role"), await can("authenticated"), await can("anon")]).toEqual([true, false, false]);
  });
});

afterAll(async () => { await sql?.end(); });
