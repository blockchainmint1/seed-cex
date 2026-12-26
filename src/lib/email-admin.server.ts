/**
 * Admin → Communication → Email: announcements, the per-person email history,
 * link clicks and the subscriber list. Server-only; every caller has already
 * been checked as an unlocked admin (email-admin.functions.ts).
 *
 * Sending is two steps so nobody is emailed twice: createCampaign saves one
 * waiting line per address (unique per send), then sendCampaignBatch claims
 * waiting lines in the database before it sends them. A line whose send was
 * cut off stays "sending" and is never retried automatically. A send that
 * didn't finish is recovered from the archive (recoverCampaign, and the same
 * sendCampaignBatch to carry on): nothing waits forever without an action.
 */
import { SITE } from "./email/components";
import { parseBody, personalize } from "./email/compose";
import { makeUnsubToken, trackLinks } from "./email/links";
import { renderTemplate, TEMPLATES, type TemplateName } from "./email/registry";
import type { AnnouncementProps } from "./email/templates/announcement";
import { EMAIL_FROM, EMAIL_REPLY_TO } from "./email/send.server";
import { sesConfigured, sesSend } from "./email/ses.server";
import { isPlaceholderEmail } from "./key-signin/rules";
import { isCoinAudience, coinEmailStatus } from "./coin-waitlist";
import { campaignCounts, campaignRecovery, INTERRUPTED_AFTER_MINUTES, RECOVERY_NOTES, type RecoveryAction, audienceKind, isAccountAudience, BATCH_SIZE, cleanEmail, cleanSearch, draftProblem, MAX_RECIPIENTS, parseSubscriberLines, resubscribeReasonProblem, templateRows, uniquePeople, type Draft, type Person } from "./email-admin";

async function db() {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
}
function linkSecret(): string {
  const s = process.env["EMAIL_LINK_SECRET"];
  if (!s) throw new Error("Email links aren't set up right now.");
  return s;
}

async function recipientsFor(audience: string): Promise<{ people: Person[]; label: string; kind: "class" | "news"; setKey?: string } | null> {
  const a = audienceKind(audience);
  if (!a) return null;
  const sb = await db();
  if (isAccountAudience(audience)) {
    // One identified PIN reset. The bare "pin_reset" key renders previews only and has no recipients.
    const { pinResetBatchOf } = await import("./approval-pin/team-reset");
    const batchId = pinResetBatchOf(audience);
    if (!batchId) return null;
    const { pinNoticeFor } = await import("./approval-pin/team-reset.server");
    const notice = await pinNoticeFor(batchId);
    return notice ? { kind: "class", label: notice.label, people: notice.plan.recipients, setKey: notice.setKey } : null;
  }
  if (isCoinAudience(audience)) {
    const rows: { email: string }[] = [];
    for (let from = 0; from < MAX_RECIPIENTS; from += 1000) {
      const { data, error } = await sb.from("seeds_coin_waitlist").select("email").not("confirmed_at", "is", null).is("unsubscribed_at", null).order("email").range(from, from + 999);
      if (error) return null;
      rows.push(...(data ?? []));
      if ((data ?? []).length < 1000) break;
    }
    return { kind: "news", label: "SEEDS coin waitlist", people: uniquePeople(rows, isPlaceholderEmail) };
  }
  if (a.kind === "class") {
    const [{ data: cls }, { data: regs, error }] = await Promise.all([
      sb.from("ignite_classes").select("name").eq("id", a.classId!).maybeSingle(),
      sb.from("ignite_registrations").select("email, full_name, user_id").eq("class_id", a.classId!).eq("status", "confirmed").order("id").limit(MAX_RECIPIENTS),
    ]);
    if (!cls || error) return null;
    return { kind: "class", label: `${cls.name} students`, people: uniquePeople((regs ?? []).map((r) => ({ email: r.email, name: r.full_name, userId: r.user_id })), isPlaceholderEmail) };
  }
  const rows: { email: string; name: string | null }[] = [];
  for (let from = 0; from < MAX_RECIPIENTS; from += 1000) {
    const { data, error } = await sb.from("email_subscribers").select("email, name").eq("status", "subscribed").order("email").range(from, from + 999);
    if (error) return null;
    rows.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  return { kind: "news", label: "Seeds news subscribers", people: uniquePeople(rows, isPlaceholderEmail) };
}

/** `expect` is set for account notices: the fingerprint of the recipients counted here, which the send must still match. */
export type AudienceOption = { key: string; label: string; count: number; kind: "class" | "news"; expect?: string };
export type CampaignRow = {
  id: string; subject: string; audienceLabel: string; createdAt: string; trackLinks: boolean;
  total: number; sent: number; failed: number; waiting: number; interrupted: number; skipped: number; clicks: number; clickers: number;
};

export async function emailOverview(): Promise<{ audiences: AudienceOption[]; accountNoticeProblem: string | null; campaigns: CampaignRow[]; subscribed: number; unsubscribed: number; ready: boolean }> {
  const sb = await db();
  const [{ data: classes }, { data: camps }, sub, unsub] = await Promise.all([
    sb.from("ignite_classes").select("id, name, starts_at").order("starts_at", { ascending: true }),
    sb.from("email_campaigns").select("id, subject, audience_label, created_at, track_links").order("created_at", { ascending: false }).limit(50),
    sb.from("email_subscribers").select("id", { count: "exact", head: true }).eq("status", "subscribed"),
    sb.from("email_subscribers").select("id", { count: "exact", head: true }).eq("status", "unsubscribed"),
  ]);
  const audiences: AudienceOption[] = [];
  for (const c of classes ?? []) {
    const r = await recipientsFor(`class:${c.id}`);
    if (r) audiences.push({ key: `class:${c.id}`, label: r.label, count: r.people.length, kind: "class" });
  }
  audiences.push({ key: "subscribers", label: "Seeds news subscribers", count: sub.count ?? 0, kind: "news" });
  const coin = await sb.from("seeds_coin_waitlist").select("id", { count: "exact", head: true }).not("confirmed_at", "is", null).is("unsubscribed_at", null);
  if (coin.error) throw new Error("Couldn't load the coin waitlist.");
  audiences.push({ key: "coin_waitlist", label: "SEEDS coin waitlist — confirmed, coin updates only", count: coin.count ?? 0, kind: "news" });
  // One entry per PIN reset that still has members to tell. `expect` pins the send to the list shown here.
  // If a reset's list can't be read whole, no account notice is offered at all and the page says why.
  let accountNoticeProblem: string | null = null;
  try {
    const { pinNotices } = await import("./approval-pin/team-reset.server");
    for (const n of await pinNotices()) {
      if (n.plan.recipients.length) audiences.push({ key: n.audience, label: `${n.label} — account notice`, count: n.plan.recipients.length, kind: "class", expect: n.setKey });
    }
  } catch (e) {
    console.error("[email-admin] PIN notice unavailable", e instanceof Error ? e.message : e);
    accountNoticeProblem = "The PIN reset notice can't be offered right now: its member list couldn't be read in full. Nothing was sent.";
  }
  const ids = (camps ?? []).map((c) => c.id);
  const { data: stats } = ids.length ? await sb.rpc("email_campaign_stats", { _ids: ids }) : { data: [] };
  const by = new Map((stats ?? []).map((s) => [s.campaign_id, s]));
  return {
    audiences, accountNoticeProblem, subscribed: sub.count ?? 0, unsubscribed: unsub.count ?? 0, ready: sesConfigured(),
    campaigns: (camps ?? []).map((c) => {
      const s = by.get(c.id);
      const n = (v: number | null | undefined) => Number(v ?? 0);
      return { id: c.id, subject: c.subject, audienceLabel: c.audience_label, createdAt: c.created_at, trackLinks: c.track_links,
        total: n(s?.total), sent: n(s?.sent), failed: n(s?.failed), waiting: n(s?.waiting), interrupted: n(s?.interrupted), skipped: n(s?.skipped), clicks: n(s?.clicks), clickers: n(s?.clickers) };
    }),
  };
}

function propsFor(d: { subject: string; body: string; eyebrow: string | null; button_label: string | null; button_url: string | null; kind: string; audience?: string }, name: string | null, unsubscribeUrl?: string): AnnouncementProps {
  return {
    subject: personalize(d.subject, name).slice(0, 160),
    eyebrow: d.eyebrow?.trim() || (isAccountAudience(d.audience ?? "") ? "Account notice" : d.kind === "class" ? "To the Moon class" : "Seeds news"),
    blocks: parseBody(personalize(d.body, name)),
    kind: d.kind === "news" ? "news" : "class",
    coinUpdates: isCoinAudience(d.audience ?? ""),
    ...(isAccountAudience(d.audience ?? "") ? { account: true } : {}),
    ...(d.button_label && d.button_url ? { button: { label: d.button_label, url: d.button_url } } : {}),
    ...(unsubscribeUrl ? { unsubscribeUrl } : {}),
  };
}
const draftRow = (d: Draft, kind: "class" | "news") => ({
  subject: d.subject.trim(), body: d.body.trim(), eyebrow: d.eyebrow.trim() || null,
  button_label: d.buttonLabel.trim() || null, button_url: d.buttonUrl.trim() || null, kind,
});

/** The email exactly as it will look, for the on-page preview. Sends nothing. */
export async function previewDraft(d: Draft, kind: "class" | "news", coinUpdates = false, account = false): Promise<{ html: string; subject: string }> {
  const r = await renderTemplate("announcement", propsFor({ ...draftRow(d, kind), audience: coinUpdates ? "coin_waitlist" : account ? "pin_reset" : "" }, "Alex", kind === "news" ? `${SITE}/api/public/email/unsubscribe?t=preview` : undefined));
  return { html: r.html, subject: r.subject };
}

/** Saves the send and one waiting line per person, all or nothing. Nothing is emailed yet. */
export async function createCampaign(input: Draft & { audience: string; trackLinks: boolean; expect?: string }, adminId: string): Promise<{ id: string; total: number }> {
  const problem = draftProblem(input);
  if (problem) throw new Error(problem);
  if (!sesConfigured()) throw new Error("Email isn't set up right now.");
  const aud = await recipientsFor(input.audience);
  if (!aud) throw new Error("Pick who this goes to.");
  if (!aud.people.length) throw new Error("Nobody is in that group yet.");
  // An account notice goes to exactly the people the admin was shown, or to nobody.
  if (aud.setKey && input.expect !== aud.setKey) {
    const { PIN_NOTICE_CHANGED } = await import("./approval-pin/team-reset");
    throw new Error(PIN_NOTICE_CHANGED);
  }
  const sb = await db();
  const row = draftRow(input, aud.kind);
  // One database transaction saves the send and every line, or nothing at all (migration 0288, audit SEEDS-017).
  // A failure here can't leave part of the list "waiting" in a send that never starts.
  const { data: campId, error } = await sb.rpc("prepare_email_campaign", {
    _campaign: { ...row, audience: input.audience, audience_label: aud.label, track_links: input.trackLinks, created_by: adminId },
    _people: aud.people.map((p) => ({ user_id: p.userId, to_email: p.email, to_name: p.name, subject: personalize(row.subject, p.name).slice(0, 200) })),
  });
  if (error || typeof campId !== "string" || !campId) {
    console.error("[email-admin] campaign not saved", error?.message);
    throw new Error("Couldn't save this email. Nothing was saved and nothing was sent. You can try again.");
  }
  const camp = { id: campId };
  // The archive must hold one line per person shown. If it doesn't, say so before anything is sent.
  const lined = await sb.from("email_messages").select("id", { count: "exact", head: true }).eq("campaign_id", camp.id);
  if (lined.error || lined.count !== aud.people.length) {
    console.error("[email-admin] campaign lines do not match its recipients", { id: camp.id, people: aud.people.length, lined: lined.count });
    // Cancel what was lined up, so nothing can go out from a list nobody approved and nobody counts as "waiting".
    const { error: cancelError } = await sb.from("email_messages").update({ status: "skipped", note: "Cancelled: the saved list did not match the people chosen" }).eq("campaign_id", camp.id).eq("status", "queued");
    throw new Error(cancelError
      ? "The list saved for this email doesn't match the people it was meant for, and it couldn't be cancelled. Don't send it; open Sent emails to see what was saved."
      : "The list saved for this email didn't match the people it was meant for, so it was cancelled. Nothing was sent. Try again.");
  }
  console.info("[email-admin] campaign created", { id: camp.id, by: adminId, people: aud.people.length, audience: input.audience });
  return { id: camp.id, total: aud.people.length };
}

/** Sends the next waiting emails of one send. Call until `left` is 0. */
export async function sendCampaignBatch(campaignId: string): Promise<{ sent: number; failed: number; skipped: number; left: number }> {
  if (!sesConfigured()) throw new Error("Email isn't set up right now.");
  const sb = await db();
  const { data: camp } = await sb.from("email_campaigns").select("id, subject, body, eyebrow, button_label, button_url, kind, track_links, audience").eq("id", campaignId).maybeSingle();
  if (!camp) throw new Error("That email wasn't found.");
  const { data: claimed, error } = await sb.rpc("claim_email_batch", { _campaign: campaignId, _n: BATCH_SIZE });
  if (error) throw new Error("Couldn't start sending. Nothing was sent in this step.");
  const rows = claimed ?? [];
  const subs = new Map<string, { id: string; status: string }>();
  if (camp.kind === "news" && rows.length) {
    if (isCoinAudience(camp.audience)) {
      const { data, error } = await sb.from("seeds_coin_waitlist").select("id, email, unsubscribed_at, confirmed_at").in("email", rows.map((r) => r.to_email));
      if (error) throw new Error("Couldn't check coin email choices. Nothing was sent in this step.");
      for (const s of data ?? []) subs.set(s.email, { id: s.id, status: !s.unsubscribed_at && s.confirmed_at ? "subscribed" : "unavailable" });
    } else {
      const { data } = await sb.from("email_subscribers").select("id, email, status").in("email", rows.map((r) => r.to_email));
      for (const s of data ?? []) subs.set(s.email, { id: s.id, status: s.status });
    }
  }
  // An account notice is checked again before every batch, a resumed one included (audit SEEDS-015): someone
  // who no longer needs it is skipped with the reason. If that check can't be completed, nothing in this batch is
  // sent and its lines go back to waiting, so trying again is safe.
  let noticeSkips = new Map<string, string>();
  if (isAccountAudience(camp.audience) && rows.length) {
    try {
      const { pinResetBatchOf } = await import("./approval-pin/team-reset");
      const { pinNoticeSkips } = await import("./approval-pin/team-reset.server");
      noticeSkips = await pinNoticeSkips(pinResetBatchOf(camp.audience), campaignId, rows);
    } catch (e) {
      console.error("[email-admin] notice check failed; batch returned to waiting", campaignId, e instanceof Error ? e.message : "error");
      const back = await sb.from("email_messages").update({ status: "queued" }).in("id", rows.map((r) => r.id)).eq("status", "sending").select("id");
      if (back.error) console.error("[email-admin] batch could not be returned to waiting", campaignId);
      throw new Error("Couldn't check who still needs this notice, so nothing was sent in this step. Open this email under Sent emails to carry on or cancel.");
    }
  }
  const out = { sent: 0, failed: 0, skipped: 0, left: 0 };
  const one = async (m: (typeof rows)[number]) => {
    const done = async (patch: { status: "sent" | "failed" | "skipped"; note?: string; ses_message_id?: string }) => {
      const row = { ...patch, sent_at: patch.status === "sent" ? new Date().toISOString() : null };
      const saved = await sb.from("email_messages").update(row).eq("id", m.id).eq("status", "sending").select("id");
      // The mail service accepted it. If the line was marked "not sent" while this was in flight, the known
      // result wins: it is recorded as sent, counted once, and that person is not offered again (audit SEEDS-017).
      if (patch.status === "sent" && !saved.error && !saved.data?.length) {
        await sb.from("email_messages").update({ ...row, note: null }).eq("id", m.id).eq("status", "failed").eq("note", RECOVERY_NOTES.mark_interrupted);
      }
    };
    const stale = noticeSkips.get(m.id);
    if (stale) { out.skipped++; await done({ status: "skipped", note: stale }); return; }
    let unsubscribeUrl: string | undefined;
    if (camp.kind === "news") {
      const s = subs.get(m.to_email);
      // Someone who unsubscribed after the send was lined up is never emailed.
      if (!s || s.status !== "subscribed") { out.skipped++; await done({ status: "skipped", note: "Unsubscribed before this was sent." }); return; }
      unsubscribeUrl = `${SITE}/api/public/email/unsubscribe?t=${encodeURIComponent(makeUnsubToken(linkSecret(), isCoinAudience(camp.audience) ? "coin" : "news", s.id))}`;
    }
    try {
      if (isCoinAudience(camp.audience)) {
        const { data: eligible, error: eligibilityError } = await sb.from("seeds_coin_waitlist").select("id")
          .eq("email", m.to_email).not("confirmed_at", "is", null).is("unsubscribed_at", null).maybeSingle();
        if (eligibilityError) throw new Error("Couldn't verify coin-email consent.");
        if (!eligible) { out.skipped++; await done({ status: "skipped", note: "Coin email not confirmed or unsubscribed." }); return; }
      }
      const r = await renderTemplate("announcement", propsFor(camp, m.to_name, unsubscribeUrl));
      const html = camp.track_links ? trackLinks(r.html, linkSecret(), SITE, m.id, unsubscribeUrl ? [unsubscribeUrl] : []) : r.html;
      const res = await sesSend({ from: EMAIL_FROM, replyTo: EMAIL_REPLY_TO, to: m.to_email, subject: r.subject, html, text: r.text, ...(unsubscribeUrl ? { unsubscribeUrl } : {}) });
      out.sent++;
      await done({ status: "sent", ses_message_id: res.messageId });
    } catch (e) {
      // Never log the address: the history line id is enough to find it.
      console.error("[email-admin] send failed", m.id, e instanceof Error ? e.message.replace(/[^\s@]+@[^\s@]+/g, "[address]") : "error");
      out.failed++;
      await done({ status: "failed", note: "The mail service refused or didn't answer." });
    }
  };
  for (let i = 0; i < rows.length; i += 8) await Promise.all(rows.slice(i, i + 8).map(one));
  const { count } = await sb.from("email_messages").select("id", { count: "exact", head: true }).eq("campaign_id", campaignId).eq("status", "queued");
  out.left = count ?? 0;
  return out;
}

/** One copy to the admin's own address, marked [Test]. Links are not tracked. */
export async function sendTest(d: Draft, kind: "class" | "news", admin: { userId: string; email: string; name: string }, coinUpdates = false, account = false): Promise<void> {
  const problem = draftProblem(d);
  if (problem) throw new Error(problem);
  if (!sesConfigured()) throw new Error("Email isn't set up right now.");
  const { deliver } = await import("./email/send.server");
  await deliver(admin.email, "announcement", propsFor({ ...draftRow(d, kind), audience: coinUpdates ? "coin_waitlist" : account ? "pin_reset" : "" }, admin.name), { subjectPrefix: "[Test] ", userId: admin.userId, sentBy: admin.userId });
}

export type MessageRow = { id: string; toEmail: string; toName: string | null; what: string; subject: string; status: string; note: string | null; at: string; clicks: number; lastClickedAt: string | null; campaignId: string | null };
type RawMessage = { claimed_at: string | null; id: string; to_email: string; to_name: string | null; template: string; subject: string; status: string; note: string | null; created_at: string; sent_at: string | null; click_count: number; last_clicked_at: string | null; campaign_id: string | null };
const MSG_COLS = "id, to_email, to_name, template, subject, status, note, created_at, sent_at, click_count, last_clicked_at, campaign_id, claimed_at";
const toRow = (m: RawMessage): MessageRow => ({
  id: m.id, toEmail: m.to_email, toName: m.to_name, subject: m.subject, status: m.status, note: m.note,
  what: m.template in TEMPLATES ? TEMPLATES[m.template as TemplateName].label : m.template === "ignite-message" ? "To the Moon: message from Seeds" : "Email from Seeds",
  at: m.sent_at ?? m.created_at, clicks: m.click_count, lastClickedAt: m.last_clicked_at, campaignId: m.campaign_id,
});

export async function campaignDetail(id: string) {
  const sb = await db();
  const [{ data: camp }, { data: clicks }] = await Promise.all([
    sb.from("email_campaigns").select("id, subject, body, audience_label, created_at, track_links").eq("id", id).maybeSingle(),
    sb.from("email_link_clicks").select("url").eq("campaign_id", id).order("clicked_at", { ascending: false }).limit(1000),
  ]);
  if (!camp) throw new Error("That email wasn't found.");
  // Every line, not the first 1,000: the counts and the recovery actions below must describe the whole send.
  const { collectByKey } = await import("./market-stats");
  const lines = await collectByKey<RawMessage>(async (after, limit) => {
    const q = sb.from("email_messages").select(MSG_COLS).eq("campaign_id", id).order("id").limit(limit);
    const page = await (after ? q.gt("id", after) : q);
    return page.error ? null : ((page.data ?? []) as RawMessage[]);
  }, (m) => m.id);
  if (!lines.ok) throw new Error("Couldn't read everyone on this email. Try again.");
  const msgs = [...lines.rows].sort((x, y) => (x.to_email < y.to_email ? -1 : x.to_email > y.to_email ? 1 : 0));
  const links = new Map<string, number>();
  for (const c of clicks ?? []) links.set(c.url, (links.get(c.url) ?? 0) + 1);
  const counts = campaignCounts(msgs);
  return {
    subject: camp.subject, body: camp.body, audienceLabel: camp.audience_label, createdAt: camp.created_at, trackLinks: camp.track_links,
    people: msgs.map(toRow), counts, recovery: campaignRecovery(msgs),
    links: [...links.entries()].map(([url, clicks]) => ({ url, clicks })).sort((a, b) => b.clicks - a.clicks),
  };
}

/**
 * Recovery for a send that didn't finish (audit SEEDS-017). To carry on sending, call sendCampaignBatch again.
 *  - cancel_waiting: lines never sent become "skipped", so those people are offered in the next send.
 *  - mark_interrupted: lines stuck in "sending" become "failed". Only lines picked up 15 or more minutes ago, so no batch can
 *    still be running; whether those emails went out is not known, and the note on each line says so.
 * Each line changes at most once: the update names the status it expects.
 */
export async function recoverCampaign(campaignId: string, action: RecoveryAction, adminId: string): Promise<{ changed: number }> {
  const sb = await db();
  const { data: camp, error } = await sb.from("email_campaigns").select("id").eq("id", campaignId).maybeSingle();
  if (error) throw new Error("Couldn't read that email. Nothing was changed.");
  if (!camp) throw new Error("That email wasn't found.");
  let changed = 0;
  if (action === "cancel_waiting") {
    const { data, error: e } = await sb.from("email_messages").update({ status: "skipped", note: RECOVERY_NOTES[action] }).eq("campaign_id", campaignId).eq("status", "queued").select("id");
    if (e) throw new Error("Couldn't change those lines. Open the email again to see where it stands.");
    changed = data?.length ?? 0;
  } else {
    // The database decides, line by line, from when each was picked up and by its own clock (migration 0289).
    // A line picked up less than 15 minutes ago is never touched, however old the send is.
    const { data, error: e } = await sb.rpc("mark_stale_email_sends", { _campaign: campaignId, _note: RECOVERY_NOTES[action] });
    if (e) throw new Error("Couldn't change those lines. Open the email again to see where it stands.");
    changed = Number(data ?? 0);
    if (!changed) {
      const live = await sb.from("email_messages").select("id", { count: "exact", head: true }).eq("campaign_id", campaignId).eq("status", "sending");
      if (live.count) throw new Error(`Those emails were picked up less than ${INTERRUPTED_AFTER_MINUTES} minutes ago and may still be sending. Nothing was changed.`);
    }
  }
  console.info("[email-admin] campaign recovery", { id: campaignId, action, by: adminId, changed });
  return { changed };
}

/** Everything Seeds emailed to addresses containing `q`, their link clicks and their subscribe history. */
export async function emailHistory(qRaw: string) {
  const q = cleanSearch(qRaw);
  if (!q) throw new Error("Type at least 3 letters of an email address.");
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const sb = await db();
  const [{ data: msgs }, { data: subs }, { data: events }, { data: coin }] = await Promise.all([
    sb.from("email_messages").select(MSG_COLS).ilike("to_email", like).order("created_at", { ascending: false }).limit(200),
    sb.from("email_subscribers").select("email, name, status, source, created_at, updated_at").ilike("email", like).order("email").limit(20),
    sb.from("email_subscriber_events").select("email, action, source, at, reason").ilike("email", like).order("at", { ascending: false }).limit(100),
    sb.from("seeds_coin_waitlist").select("email, created_at, unsubscribed_at, confirmed_at").ilike("email", like).order("email").limit(20),
  ]);
  const clicked = (msgs ?? []).filter((m) => m.click_count > 0).map((m) => m.id);
  const { data: clicks } = clicked.length
    ? await sb.from("email_link_clicks").select("message_id, url, clicked_at").in("message_id", clicked).order("clicked_at", { ascending: false }).limit(300)
    : { data: [] };
  return {
    messages: (msgs ?? []).map(toRow),
    clicks: (clicks ?? []).map((c) => ({ messageId: c.message_id, url: c.url, at: c.clicked_at })),
    subscribers: [...(subs ?? []).map((s) => ({ email: s.email, name: s.name, status: s.status, source: s.source, since: s.updated_at })), ...(coin ?? []).map((s) => ({ email: s.email, name: null, status: coinEmailStatus(s), source: "coin_waitlist", since: s.unsubscribed_at ?? s.created_at }))],
    events: (events ?? []).map((e) => ({ email: e.email, action: e.action, source: e.source, at: e.at, reason: e.reason })),
  };
}

export async function listSubscribers(qRaw: string) {
  const sb = await db();
  let query = sb.from("email_subscribers").select("email, name, status, source, updated_at").order("updated_at", { ascending: false }).limit(300);
  const q = cleanSearch(qRaw);
  if (q) query = query.ilike("email", `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  const { data, error } = await query;
  if (error) throw new Error("Couldn't load subscribers.");
  return (data ?? []).map((s) => ({ email: s.email, name: s.name, status: s.status, source: s.source, since: s.updated_at }));
}

export async function addSubscribers(text: string, adminId: string): Promise<{ added: number; unchanged: number; bad: string[] }> {
  const { ok, bad } = parseSubscriberLines(text);
  const sb = await db();
  let added = 0, unchanged = 0;
  for (const p of ok) {
    if (isPlaceholderEmail(p.email)) { bad.push(p.email); continue; }
    // Someone who unsubscribed themselves is never quietly added back by a pasted list.
    const { data: cur } = await sb.from("email_subscribers").select("status").eq("email", p.email).maybeSingle();
    if (cur) { unchanged++; continue; }
    const { data, error } = await sb.rpc("set_email_subscription", { _email: p.email, _name: p.name ?? "", _subscribed: true, _source: "admin_list", _by: adminId });
    if (error) bad.push(p.email); else if (data === "subscribed") added++; else unchanged++;
  }
  return { added, unchanged, bad };
}

/** Audit SB1: an unsubscribed address is switched back on only with a typed reason, saved in the history with the admin. */
export async function setSubscriber(emailRaw: string, subscribed: boolean, adminId: string, reason?: string): Promise<void> {
  const email = cleanEmail(emailRaw);
  if (!email) throw new Error("That isn't an email address.");
  const sb = await db();
  if (subscribed) {
    const { data: cur } = await sb.from("email_subscribers").select("status").eq("email", email).maybeSingle();
    if (cur?.status === "unsubscribed") {
      const problem = resubscribeReasonProblem(reason);
      if (problem) throw new Error(problem);
      const { error } = await sb.rpc("resubscribe_email_with_reason", { _email: email, _reason: (reason ?? "").trim(), _by: adminId });
      if (error) throw new Error("Couldn't save that change.");
      console.info("[email-admin] subscription switched back on with a reason", { by: adminId });
      return;
    }
  }
  const { error } = await sb.rpc("set_email_subscription", { _email: email, _name: "", _subscribed: subscribed, _source: "admin", _by: adminId });
  // The database refuses the switch-back if the person unsubscribed between the read above and this call.
  if (error) throw new Error(error.message.includes("RESUBSCRIBE_NEEDS_REASON") ? resubscribeReasonProblem("") ?? "A reason is needed." : "Couldn't save that change.");
  console.info("[email-admin] subscription set", { by: adminId, subscribed });
}

/** Every email Seeds can send, with its sample subject. Reads the registry only; sends nothing. */
export function emailTemplates() {
  return templateRows((Object.keys(TEMPLATES) as TemplateName[]).map((name) => {
    const t = TEMPLATES[name] as { label: string; sentWhen: string; category: string; subject: (p: unknown) => string; sample: unknown };
    return { name, label: t.label, sentWhen: t.sentWhen, category: t.category, subject: t.subject(t.sample) };
  }));
}

/** One template rendered with its built-in sample data, for the on-page preview. Sends nothing. */
export async function previewTemplate(name: string): Promise<{ html: string; subject: string }> {
  if (!(name in TEMPLATES)) throw new Error("That email template doesn't exist.");
  const r = await renderTemplate(name as TemplateName, TEMPLATES[name as TemplateName].sample as never);
  return { html: r.html, subject: r.subject };
}
