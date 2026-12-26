/**
 * Runs the real send code (email-admin.server.ts) and the real PIN notice reader in a separate bun
 * process against the in-memory data API, with synthetic recipients and a mail sender that only
 * counts. A separate process because module mocks leak between test files otherwise.
 *
 * The stand-ins for the three database functions keep the rule each one has on PostgreSQL; those
 * rules themselves are tested on a real database in email-campaign-database.test.ts.
 */
import { spawnSync } from "node:child_process";

const SCRIPT = (body: string) => `
  import { mock } from "bun:test";
  const { fakeDb, fakeClient } = await import("./src/lib/testing/fake-data-api.ts");
  const BATCH = "00000000-0000-4000-8000-000000000001";
  const db = fakeDb({ approval_pin_reset_batches: [{ id: BATCH, created_at: "2026-12-26T10:00:00.000Z" }],
    approval_pin_reset_members: [], approval_pins: [], email_campaigns: [], email_messages: [], email_link_clicks: [], profiles: [] }, 1000);
  db.users = {};
  // The mail sender is a counter. hold(): every send waits until release() is called, as a slow mail service would.
  const mail = { sent: [], failFor: new Set(), dieAfter: Infinity, inFlight: 0, gate: null, open: null,
    hold() { this.gate = new Promise((r) => { this.open = r; }); }, release() { this.open?.(); this.gate = null; } };
  const MINUTE = 60_000;
  let saves = 0, failSave = null;
  db.rpc = (name, args) => {
    if (name === "prepare_email_campaign") {
      saves++;
      // All or nothing: a failure part-way through the list leaves no campaign and no line.
      if (failSave && failSave(saves, args._people.length)) return { data: null, error: { message: "simulated write failure after the first 500 rows" } };
      const emails = args._people.map((p) => p.to_email);
      if (new Set(emails).size !== emails.length) return { data: null, error: { message: "duplicate key value violates unique constraint" } };
      // As migration 0290: one live line per member per account notice, across every send.
      const notice = String(args._campaign.audience).startsWith("pin_reset:") ? args._campaign.audience : null;
      const live = (m) => m.notice_key === notice && ["queued", "sending", "sent"].includes(m.status);
      if (notice && args._people.some((p) => db.tables.email_messages.some((m) => live(m) && m.user_id === p.user_id))) {
        return { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "email_messages_one_live_notice"' } };
      }
      const id = "c" + String(db.tables.email_campaigns.length + 1).padStart(4, "0");
      db.tables.email_campaigns.push({ id, created_at: new Date().toISOString(), ...args._campaign });
      args._people.forEach((p, i) => db.tables.email_messages.push({ id: id + "-" + String(i).padStart(6, "0"), campaign_id: id, status: "queued", claimed_at: null, notice_key: notice, ses_message_id: null, template: "announcement", note: null, sent_at: null, click_count: 0, last_clicked_at: null, created_at: new Date().toISOString(), ...p }));
      return { data: id, error: null };
    }
    if (name === "claim_email_batch") {
      const rows = db.tables.email_messages.filter((m) => m.campaign_id === args._campaign && m.status === "queued").slice(0, Math.min(Math.max(args._n, 1), 100));
      for (const r of rows) { r.status = "sending"; r.claimed_at = new Date().toISOString(); }
      return { data: rows.map((r) => ({ ...r })), error: null };
    }
    if (name === "record_stale_email_sent") {
      const rows = db.tables.email_messages.filter((m) => m.id === args._line && m.campaign_id === args._campaign && m.status === "sending" && m.claimed_at && Date.parse(m.claimed_at) <= Date.now() - 15 * MINUTE);
      for (const r of rows) { r.status = "sent"; r.sent_at = r.claimed_at; r.note = args._note; }
      return { data: rows.length, error: null };
    }
    if (name === "mark_stale_email_sends") {
      // As migration 0289: only lines picked up 15 or more minutes ago (tested on PostgreSQL in email-campaign-database.test.ts).
      const rows = db.tables.email_messages.filter((m) => m.campaign_id === args._campaign && m.status === "sending" && m.claimed_at && Date.parse(m.claimed_at) <= Date.now() - 15 * MINUTE);
      for (const r of rows) { r.status = "failed"; r.note = args._note; }
      return { data: rows.length, error: null };
    }
    throw new Error("unexpected rpc " + name);
  };
  mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: fakeClient(db) }));
  mock.module("./src/lib/email/ses.server.ts", () => ({ sesConfigured: () => true, sesSend: async ({ to }) => {
    mail.inFlight++;
    if (mail.gate) await mail.gate;
    if (mail.sent.length >= mail.dieAfter) throw new Error("process stopped");
    if (mail.failFor.has(to)) throw new Error("refused");
    mail.sent.push(to); return { messageId: "ses-" + mail.sent.length };
  } }));
  const { pinNoticeFor } = await import("./src/lib/approval-pin/team-reset.server.ts");
  process.env.EMAIL_LINK_SECRET = "test-only-secret";
  const { createCampaign, sendCampaignBatch, campaignDetail, recoverCampaign, confirmAccepted } = await import("./src/lib/email-admin.server.ts");
  const { PIN_RESET_DRAFT, pinResetAudience } = await import("./src/lib/approval-pin/team-reset.ts");
  const same = (a, b, what) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(what + ": got " + JSON.stringify(a) + ", wanted " + JSON.stringify(b)); };
  const id = (i) => "m" + String(i).padStart(5, "0");
  const wipe = (n) => { for (let i = 0; i < n; i++) { db.tables.approval_pin_reset_members.push({ batch_id: BATCH, user_id: id(i) }); db.users[id(i)] = { email: id(i) + "@members.test" }; } };
  const eligible = async () => (await pinNoticeFor(BATCH)).plan.recipients.length;
  const start = async () => createCampaign({ ...PIN_RESET_DRAFT, audience: pinResetAudience(BATCH), trackLinks: false, expect: (await pinNoticeFor(BATCH)).setKey }, "admin");
  const sendAll = async (campaignId) => { for (let i = 0; i < 500; i++) { const r = await sendCampaignBatch(campaignId); if (r.stopped || !r.left || (!r.sent && !r.failed && !r.skipped)) return r; } };
  const accepted = (address) => mail.sent.filter((to) => to === address).length;
  const settled = async (promises) => (await Promise.allSettled(promises)).map((r) => r.status === "fulfilled" ? r.value : { refused: r.reason.message });
  const refused = async (fn, pattern) => { try { await fn(); } catch (e) { if (pattern.test(e.message)) return; throw new Error("wrong error: " + e.message); } throw new Error("should have been refused"); };
  const statuses = () => { const out = {}; for (const m of db.tables.email_messages) out[m.status] = (out[m.status] ?? 0) + 1; return out; };
  const pinOf = (i) => db.tables.approval_pins.push({ user_id: id(i) });
  const address = (i) => id(i) + "@members.test";
  const plan = async () => { const p = (await pinNoticeFor(BATCH)).plan; return { toSend: p.recipients.length, alreadySet: p.alreadySet, alreadySent: p.alreadySent }; };
  const until = async (what) => { for (let i = 0; i < 400; i++) { if (what()) return; await new Promise((r) => setTimeout(r, 5)); } throw new Error("timed out waiting"); };
  const once = () => { if (new Set(mail.sent).size !== mail.sent.length) throw new Error("someone was emailed twice"); };
  console.error = () => {}; console.info = () => {};
  ${body}
`;

export function runEmailCase(body: string): { stderr: string; exitCode: number | null } {
  const r = spawnSync("bun", ["-e", SCRIPT(body)], { encoding: "utf8", timeout: 170_000 });
  return { stderr: r.stderr ?? "", exitCode: r.status };
}
/** Each case starts its own process, and the large ones take a few seconds on a busy machine. */
export const EMAIL_CASE_TIMEOUT = 180_000;
