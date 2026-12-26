import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { campaignCounts, campaignRecovery, INTERRUPTED_AFTER_MINUTES, RECOVERY_NOTES } from "./email-admin";

/**
 * SEEDS-017: the real send code (email-admin.server.ts) and the real PIN notice reader against the
 * in-memory data API. Synthetic recipients only; the mail sender is a counter. The stand-in's
 * prepare_email_campaign saves all or nothing, as migration 0288 does on PostgreSQL (that
 * behaviour itself is tested on a real database in email-campaign-database.test.ts).
 */
const run = (body: string) => Bun.spawnSync(["bun", "-e", `
  import { mock } from "bun:test";
  const { fakeDb, fakeClient } = await import("./src/lib/testing/fake-data-api.ts");
  const BATCH = "00000000-0000-4000-8000-000000000001";
  const db = fakeDb({ approval_pin_reset_batches: [{ id: BATCH, created_at: "2026-12-26T10:00:00.000Z" }],
    approval_pin_reset_members: [], approval_pins: [], email_campaigns: [], email_messages: [], email_link_clicks: [], profiles: [] }, 1000);
  db.users = {};
  const mail = { sent: [], failFor: new Set(), dieAfter: Infinity };
  let saves = 0, failSave = null;
  db.rpc = (name, args) => {
    if (name === "prepare_email_campaign") {
      saves++;
      // All or nothing: a failure part-way through the list leaves no campaign and no line.
      if (failSave && failSave(saves, args._people.length)) return { data: null, error: { message: "simulated write failure after the first 500 rows" } };
      const emails = args._people.map((p) => p.to_email);
      if (new Set(emails).size !== emails.length) return { data: null, error: { message: "duplicate key value violates unique constraint" } };
      const id = "c" + String(db.tables.email_campaigns.length + 1).padStart(4, "0");
      db.tables.email_campaigns.push({ id, created_at: new Date().toISOString(), ...args._campaign });
      args._people.forEach((p, i) => db.tables.email_messages.push({ id: id + "-" + String(i).padStart(6, "0"), campaign_id: id, status: "queued", template: "announcement", note: null, sent_at: null, click_count: 0, last_clicked_at: null, created_at: new Date().toISOString(), ...p }));
      return { data: id, error: null };
    }
    if (name === "claim_email_batch") {
      const rows = db.tables.email_messages.filter((m) => m.campaign_id === args._campaign && m.status === "queued").slice(0, Math.min(Math.max(args._n, 1), 100));
      for (const r of rows) r.status = "sending";
      return { data: rows.map((r) => ({ ...r })), error: null };
    }
    throw new Error("unexpected rpc " + name);
  };
  mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: fakeClient(db) }));
  mock.module("./src/lib/email/ses.server.ts", () => ({ sesConfigured: () => true, sesSend: async ({ to }) => {
    if (mail.sent.length >= mail.dieAfter) throw new Error("process stopped");
    if (mail.failFor.has(to)) throw new Error("refused");
    mail.sent.push(to); return { messageId: "ses-" + mail.sent.length };
  } }));
  const { pinNoticeFor } = await import("./src/lib/approval-pin/team-reset.server.ts");
  const { createCampaign, sendCampaignBatch, campaignDetail, recoverCampaign } = await import("./src/lib/email-admin.server.ts");
  const { PIN_RESET_DRAFT, pinResetAudience } = await import("./src/lib/approval-pin/team-reset.ts");
  const same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(what + ": got " + JSON.stringify(a) + ", wanted " + JSON.stringify(b)); };
  const id = (i) => "m" + String(i).padStart(5, "0");
  const wipe = (n) => { for (let i = 0; i < n; i++) { db.tables.approval_pin_reset_members.push({ batch_id: BATCH, user_id: id(i) }); db.users[id(i)] = { email: id(i) + "@members.test" }; } };
  const eligible = async () => (await pinNoticeFor(BATCH)).plan.recipients.length;
  const start = async () => createCampaign({ ...PIN_RESET_DRAFT, audience: pinResetAudience(BATCH), trackLinks: false, expect: (await pinNoticeFor(BATCH)).setKey }, "admin");
  const sendAll = async (campaignId) => { for (let i = 0; i < 500; i++) { const r = await sendCampaignBatch(campaignId); if (!r.left || (!r.sent && !r.failed && !r.skipped)) return; } };
  const refused = async (fn, pattern) => { try { await fn(); } catch (e) { if (pattern.test(e.message)) return; throw new Error("wrong error: " + e.message); } throw new Error("should have been refused"); };
  const statuses = () => { const out = {}; for (const m of db.tables.email_messages) out[m.status] = (out[m.status] ?? 0) + 1; return out; };
  const once = () => { if (new Set(mail.sent).size !== mail.sent.length) throw new Error("someone was emailed twice"); };
  console.error = () => {}; console.info = () => {};
  ${body}
`], { stdout: "pipe", stderr: "pipe", timeout: 120_000 });
const ok = (r: ReturnType<typeof run>) => { expect(r.stderr.toString()).toBe(""); expect(r.exitCode).toBe(0); };

describe("a send is saved whole or not at all (SEEDS-017)", () => {
  test("501 recipients, the write fails part-way: nothing is saved, all 501 are still eligible, and the retry reaches all 501 once", () => ok(run(`
    wipe(501);
    same(await eligible(), 501, "eligible at first");
    failSave = (n) => n === 1;
    await refused(start, /Nothing was saved and nothing was sent/);
    same([db.tables.email_campaigns.length, db.tables.email_messages.length], [0, 0], "no campaign, no waiting line");
    same(await eligible(), 501, "eligible at the next preview");
    failSave = null;
    const made = await start();
    same([made.total, db.tables.email_messages.length], [501, 501], "the retry holds everyone");
    await sendAll(made.id);
    once();
    same([mail.sent.length, statuses(), await eligible()], [501, { sent: 501 }, 0], "everyone sent once, nobody left waiting");
  `)));
  for (const n of [500, 1001]) {
    test(`${n} recipients: one send, ${n} lines, each person once, and the archive counts add up`, () => ok(run(`
      wipe(${n});
      const made = await start();
      same(made.total, ${n}, "lined up");
      await sendAll(made.id);
      once();
      const detail = await campaignDetail(made.id);
      same([mail.sent.length, detail.people.length, detail.counts, detail.recovery], [${n}, ${n}, { total: ${n}, waiting: 0, sending: 0, sent: ${n}, failed: 0, skipped: 0 }, { waiting: 0, interrupted: 0, inProgress: 0 }], "archive");
      same(await eligible(), 0, "nobody is offered again");
    `)));
  }
  test("a list with the same address twice is refused whole", () => ok(run(`
    wipe(3); db.users[id(2)] = { email: id(1) + "@members.test" };
    await refused(start, /Nothing was saved and nothing was sent/);
    same(db.tables.email_messages.length, 0, "nothing saved");
  `)));
});

describe("a send that stops part-way can always be finished or cancelled (SEEDS-017)", () => {
  test("delivery stops after the first batch of 1,001: the rest wait; carrying on reaches exactly the rest, once", () => ok(run(`
    wipe(1001);
    const made = await start();
    const first = await sendCampaignBatch(made.id);
    const done = mail.sent.length;
    if (!(done > 0 && done < 1001)) throw new Error("the first batch should send some, not all: " + done);
    // The page was closed here. Nobody is offered in a new email while they wait, and the archive says so.
    let detail = await campaignDetail(made.id);
    same([await eligible(), detail.counts.sent, detail.counts.waiting, detail.recovery.waiting], [0, done, 1001 - done, 1001 - done], "waiting, and visible as waiting");
    await refused(start, /Nobody is in that group yet/);
    // Carry on from the archive.
    await sendAll(made.id);
    once();
    detail = await campaignDetail(made.id);
    same([mail.sent.length, detail.counts, db.tables.email_campaigns.length], [1001, { total: 1001, waiting: 0, sending: 0, sent: 1001, failed: 0, skipped: 0 }, 1], "all 1,001 once, in one send");
  `)));
  test("cancelling instead: the waiting lines are cancelled, exactly those people become eligible again, and a new send reaches them once", () => ok(run(`
    wipe(1001);
    const made = await start();
    await sendCampaignBatch(made.id);
    const done = mail.sent.length, firstRound = new Set(mail.sent);
    same((await recoverCampaign(made.id, "cancel_waiting", "admin")).changed, 1001 - done, "cancelled");
    same([statuses(), await eligible()], [{ sent: done, skipped: 1001 - done }, 1001 - done], "eligibility restored for the unsent only");
    same((await recoverCampaign(made.id, "cancel_waiting", "admin")).changed, 0, "a second cancel changes nothing");
    const again = await start();
    same(again.total, 1001 - done, "the new send holds only the unsent");
    await sendAll(again.id);
    once();
    same([mail.sent.length, mail.sent.slice(done).some((to) => firstRound.has(to)), await eligible()], [1001, false, 0], "nobody twice, nobody missed");
  `)));
  test("a batch cut off mid-send: those lines are 'cut off', not offered again until an admin marks them, and never before 15 minutes", () => ok(run(`
    wipe(120);
    const made = await start();
    mail.dieAfter = 30;
    // The process dies during the first batch: the lines it had claimed stay "sending".
    for (const m of db.tables.email_messages.slice(0, 50)) m.status = "sending";
    for (const m of db.tables.email_messages.slice(0, 30)) { m.status = "sent"; mail.sent.push(m.to_email); }
    same(statuses(), { sent: 30, sending: 20, queued: 70 }, "after the crash");
    let detail = await campaignDetail(made.id);
    same(detail.recovery, { waiting: 70, interrupted: 0, inProgress: 20 }, "too early to call them cut off");
    await refused(() => recoverCampaign(made.id, "mark_interrupted", "admin"), /less than 15 minutes ago/);
    same(await eligible(), 0, "nobody is offered again yet");
    // Later: the send is old enough.
    db.tables.email_campaigns[0].created_at = new Date(Date.now() - 16 * 60_000).toISOString();
    detail = await campaignDetail(made.id);
    same(detail.recovery, { waiting: 70, interrupted: 20, inProgress: 0 }, "now offered as cut off");
    mail.dieAfter = Infinity;
    await sendAll(made.id);
    same(statuses(), { sent: 100, sending: 20 }, "carrying on never resends a cut-off line");
    same((await recoverCampaign(made.id, "mark_interrupted", "admin")).changed, 20, "marked as not sent");
    same([statuses(), await eligible()], [{ sent: 100, failed: 20 }, 20], "the 20 are eligible again");
    const again = await start();
    await sendAll(again.id);
    once();
    same([mail.sent.length, await eligible()], [120, 0], "reconciled: everyone once");
  `)));
  test("a refused address shows as not sent and is offered again; everyone else is not", () => ok(run(`
    wipe(10); mail.failFor.add(id(4) + "@members.test");
    const made = await start();
    await sendAll(made.id);
    const detail = await campaignDetail(made.id);
    same([detail.counts, await eligible()], [{ total: 10, waiting: 0, sending: 0, sent: 9, failed: 1, skipped: 0 }, 1], "one to try again");
  `)));
});

describe("recovery rules (SEEDS-017)", () => {
  test("counts by status, and what is offered when", () => {
    const rows = [...Array(3).fill({ status: "queued" }), ...Array(2).fill({ status: "sending" }), { status: "sent" }, { status: "failed" }, { status: "skipped" }];
    const c = campaignCounts(rows);
    expect(c).toEqual({ total: 8, waiting: 3, sending: 2, sent: 1, failed: 1, skipped: 1 });
    const now = Date.parse("2026-12-26T12:00:00Z");
    expect(INTERRUPTED_AFTER_MINUTES).toBe(15);
    expect(campaignRecovery(c, "2026-12-26T11:50:00Z", now)).toEqual({ waiting: 3, interrupted: 0, inProgress: 2 });
    expect(campaignRecovery(c, "2026-12-26T11:45:00Z", now)).toEqual({ waiting: 3, interrupted: 2, inProgress: 0 });
    expect(campaignRecovery(campaignCounts([{ status: "sent" }]), "2026-12-01T00:00:00Z", now)).toEqual({ waiting: 0, interrupted: 0, inProgress: 0 });
    expect(RECOVERY_NOTES.mark_interrupted).toMatch(/may have gone out/);
  });
  test("the send is saved by one database call, and the archive offers both ways out", () => {
    const server = readFileSync("src/lib/email-admin.server.ts", "utf8");
    const create = server.slice(server.indexOf("export async function createCampaign"), server.indexOf("export async function sendCampaignBatch"));
    expect(create).toContain('sb.rpc("prepare_email_campaign"');
    expect(create).not.toMatch(/\.insert\(/);
    const page = readFileSync("src/routes/_authenticated/admin.communication.email.tsx", "utf8");
    for (const words of ["Send to the ${c.recovery.waiting} waiting", "Cancel the ${c.recovery.waiting} waiting", "Mark the ${c.recovery.interrupted} as not sent", "It isn't known whether"]) expect(page).toContain(words);
    const migration = readFileSync("drizzle/migrations/0288_prepare_email_campaign.sql", "utf8");
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.prepare_email_campaign\(jsonb, jsonb\) FROM PUBLIC, anon, authenticated;/);
    expect(JSON.parse(readFileSync("drizzle/migrations/meta/_journal.json", "utf8")).entries.at(-1).tag).toBe("0288_prepare_email_campaign");
  });
});
