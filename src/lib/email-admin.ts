/**
 * Pure rules for Admin → Communication → Email (no I/O, tested): what an
 * announcement may contain, who an audience is, and how pasted subscriber
 * lists are read.
 */
export const SUBJECT_MAX = 120;
export const BODY_MAX = 6000;
export const EYEBROW_MAX = 60;
export const BUTTON_LABEL_MAX = 40;
/** Emails sent per server call; the page keeps calling until none are waiting. */
export const BATCH_SIZE = 40;
/** Most people one send may reach. */
export const MAX_RECIPIENTS = 5000;
export const PASTE_MAX = 2000;
export const RESUBSCRIBE_REASON_MIN = 10;
export const RESUBSCRIBE_REASON_MAX = 500;

/** Audit SB1: an unsubscribed address goes back on the list only with a typed reason (the database enforces the same lengths). */
export function resubscribeReasonProblem(reason: string | null | undefined): string | null {
  const r = (reason ?? "").trim();
  if (r.length < RESUBSCRIBE_REASON_MIN) return `Say why this person should get Seeds news again (at least ${RESUBSCRIBE_REASON_MIN} characters), such as when and how they asked.`;
  if (r.length > RESUBSCRIBE_REASON_MAX) return `Keep the reason under ${RESUBSCRIBE_REASON_MAX} characters.`;
  return null;
}

const EMAIL_RE = /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>"]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function cleanEmail(v: string | null | undefined): string | null {
  const e = (v ?? "").trim().toLowerCase();
  return e.length <= 254 && EMAIL_RE.test(e) ? e : null;
}

export type Draft = { subject: string; body: string; eyebrow: string; buttonLabel: string; buttonUrl: string };

/** Why this announcement can't be sent, or null when it can. */
export function draftProblem(d: Draft): string | null {
  const s = d.subject.trim(), b = d.body.trim(), bl = d.buttonLabel.trim(), bu = d.buttonUrl.trim();
  if (s.length < 3) return "Add a subject.";
  if (s.length > SUBJECT_MAX) return `Keep the subject under ${SUBJECT_MAX} characters.`;
  if (/[\r\n]/.test(s)) return "The subject must be one line.";
  if (b.length < 10) return "Write a short message.";
  if (b.length > BODY_MAX) return `Keep the message under ${BODY_MAX.toLocaleString("en-US")} characters.`;
  if (d.eyebrow.trim().length > EYEBROW_MAX) return `Keep the small label under ${EYEBROW_MAX} characters.`;
  if (Boolean(bl) !== Boolean(bu)) return "A button needs both its words and its link.";
  if (bl.length > BUTTON_LABEL_MAX) return `Keep the button words under ${BUTTON_LABEL_MAX} characters.`;
  if (bu && !/^https:\/\/[^\s"<>]+$/.test(bu)) return "The button link must start with https://";
  return null;
}

/** class = everyone with a paid seat in one class (not an opt-in list); news = the subscriber list. */
export type AudienceKind = "class" | "news";
export function audienceKind(key: string): { kind: AudienceKind; classId?: string } | null {
  if (key === "subscribers" || key === "coin_waitlist") return { kind: "news" };
  const m = /^class:(.+)$/.exec(key);
  if (m?.[1] && UUID_RE.test(m[1])) return { kind: "class", classId: m[1] };
  return null;
}

export type Person = { email: string; name: string | null; userId: string | null };

/** One email per address: lower-cased, bad or placeholder addresses dropped, first name seen kept. */
export function uniquePeople(rows: { email: string | null; name?: string | null; userId?: string | null }[], isPlaceholder: (e: string) => boolean = () => false): Person[] {
  const seen = new Map<string, Person>();
  for (const r of rows) {
    const email = cleanEmail(r.email);
    if (!email || isPlaceholder(email) || seen.has(email)) continue;
    seen.set(email, { email, name: r.name?.trim() || null, userId: r.userId ?? null });
  }
  return [...seen.values()];
}

/** Reads pasted lines like "ann@example.com" or "ann@example.com, Ann Lee" or "Ann Lee <ann@example.com>". */
export function parseSubscriberLines(text: string): { ok: { email: string; name: string | null }[]; bad: string[] } {
  const ok = new Map<string, { email: string; name: string | null }>();
  const bad: string[] = [];
  for (const raw of text.split(/\r?\n/).slice(0, PASTE_MAX)) {
    const line = raw.trim();
    if (!line) continue;
    const angle = /^(.*)<([^>]+)>\s*$/.exec(line);
    const parts = angle ? [angle[2] ?? "", angle[1] ?? ""] : line.split(/[,;\t]/);
    const email = cleanEmail(parts[0]);
    if (!email) { bad.push(line.slice(0, 60)); continue; }
    const name = (parts[1] ?? "").trim().replace(/^"|"$/g, "").slice(0, 80) || null;
    if (!ok.has(email)) ok.set(email, { email, name });
  }
  return { ok: [...ok.values()], bad };
}

/** Search text an admin may look people up by: part of an email address. */
export function cleanSearch(q: string): string | null {
  const s = q.trim().toLowerCase();
  return s.length >= 3 && s.length <= 100 && /^[a-z0-9@._+\-]+$/.test(s) ? s : null;
}

export const STATUS_LABEL: Record<string, string> = {
  sent: "Sent", failed: "Didn't send", queued: "Waiting", sending: "Interrupted — check before resending", skipped: "Skipped",
};

export const TEMPLATE_LABEL_FALLBACK = "Email from Seeds";
