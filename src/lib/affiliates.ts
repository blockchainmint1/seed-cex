/**
 * Affiliates (pure, tested): who is sharing invite links and what the members
 * they bring in do on Seeds. Honest.Money keeps the official referral credit;
 * these are Seeds' own counts for Admin → Affiliates.
 */

/** A sign-up counts as referred only if the code is recorded within this long of joining Seeds. */
export const REFERRAL_WINDOW_MS = 7 * 86_400_000;
/** How long a browser remembers the first invite code it arrived with. */
export const REF_REMEMBER_MS = 30 * 86_400_000;
/** Members whose TSD is read for one admin view (balances go through the shared cache). */
export const MAX_TSD_MEMBERS = 200;
export const AFFILIATE_PERIODS = [7, 30, 90, 365] as const;
export type AffiliatePeriod = (typeof AFFILIATE_PERIODS)[number];
export const DEFAULT_PERIOD: AffiliatePeriod = 30;
export const periodDays = (v: unknown): AffiliatePeriod =>
  (AFFILIATE_PERIODS as readonly number[]).includes(Number(v)) ? (Number(v) as AffiliatePeriod) : DEFAULT_PERIOD;

export const REF_CODE_RE = /^[A-Za-z0-9_.-]{1,64}$/;
export const cleanCode = (v: unknown): string | null => {
  const s = typeof v === "string" ? v.trim() : "";
  return REF_CODE_RE.test(s) ? s : null;
};

/** Why a referral can't be recorded for this account, or null when it can. */
export function referralProblem(o: {
  code: string | null; accountCreatedAt: string | null; alreadyRecorded: boolean; ownCode: string | null; nowMs?: number;
}): string | null {
  if (!o.code) return "no_code";
  if (o.alreadyRecorded) return "already_recorded"; // first code wins
  if (!o.accountCreatedAt) return "no_account";
  if ((o.nowMs ?? Date.now()) - new Date(o.accountCreatedAt).getTime() > REFERRAL_WINDOW_MS) return "not_new";
  if (o.ownCode && o.ownCode.toLowerCase() === o.code.toLowerCase()) return "own_code";
  return null;
}

/** Link-preview fetchers and crawlers open invite links without a person behind them. */
const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|telegram|discord|skype|linkedin|vkshare|curl|wget|python|headless|monitor|uptime/i;
export const isAutomatedVisit = (userAgent: string | null | undefined) => !userAgent || BOT_RE.test(userAgent);

/** One entry per UTC day from (today − days + 1) to today, filling gaps with zero. */
export function fillDays(rows: { day: string; total: number; referred: number }[], days: number, nowMs = Date.now()) {
  const by = new Map(rows.map((r) => [r.day, r]));
  const out: { day: string; total: number; referred: number }[] = [];
  const today = Date.UTC(new Date(nowMs).getUTCFullYear(), new Date(nowMs).getUTCMonth(), new Date(nowMs).getUTCDate());
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today - i * 86_400_000).toISOString().slice(0, 10);
    out.push(by.get(d) ?? { day: d, total: 0, referred: 0 });
  }
  return out;
}

export type AffiliateRow = {
  code: string; ownerId: string | null; ownerName: string | null; linkSeenAt: string | null;
  clicksAll: number; clicksPeriod: number; signupsAll: number; signupsPeriod: number;
  activeMembers: number; trades: number; tradedValue: number; swaps: number; swapUsd: number;
  ignitePaid: number; igniteStarted: number; igniteUsd: number;
  /** Members this code brought in who linked a wallet / finished the setup guide. */
  setupLinked: number; setupDone: number;
  listingsPaid: number; listingsStarted: number; listingUsd: number;
  /** Paid member plans (Starter, Pro) credited to this code: every paid checkout, renewals included. */
  plansPaid: number; plansStarted: number; planUsd: number;
};
export const AFFILIATE_SORTS = ["signupsPeriod", "signupsAll", "clicksPeriod", "tradedValue", "swapUsd", "activeMembers", "ignitePaid", "igniteUsd", "setupLinked", "listingUsd", "planUsd"] as const;
export type AffiliateSort = (typeof AFFILIATE_SORTS)[number];
export const affiliateSort = (v: unknown): AffiliateSort =>
  (AFFILIATE_SORTS as readonly string[]).includes(String(v)) ? (v as AffiliateSort) : "signupsPeriod";

/** Busiest first; ties by all-time sign-ups, then clicks, then code so the order never jumps. */
export function sortAffiliates(rows: AffiliateRow[], key: AffiliateSort): AffiliateRow[] {
  return [...rows].sort((a, b) =>
    (b[key] - a[key]) || (b.signupsAll - a.signupsAll) || (b.clicksAll - a.clicksAll) || a.code.localeCompare(b.code));
}

/**
 * The invite code to credit a purchase (class seat, coin listing) to: the code this browser
 * arrived with, else the code the buyer joined Seeds with. Never the buyer's own code
 * (any letter case). Mirrors the attribution in the admin_affiliates database function.
 */
export function purchaseRefCode(o: { browserCode: unknown; joinedCode: string | null; ownCode: string | null }): string | null {
  const own = o.ownCode?.toLowerCase() ?? null;
  const ok = (c: string | null) => (c && c.toLowerCase() !== own ? c : null);
  return ok(cleanCode(o.browserCode)) ?? ok(cleanCode(o.joinedCode));
}

/**
 * The invite code to credit a paid member plan to. A plan is paid again and again, so the member who
 * brought the buyer to Seeds comes first and keeps the credit on every renewal; a code from this
 * browser counts only when the buyer joined without one. Never the buyer's own code.
 */
export function planRefCode(o: { browserCode: unknown; joinedCode: string | null; ownCode: string | null }): string | null {
  const own = o.ownCode?.toLowerCase() ?? null;
  const ok = (c: string | null) => (c && c.toLowerCase() !== own ? c : null);
  return ok(cleanCode(o.joinedCode)) ?? ok(cleanCode(o.browserCode));
}

/** An affiliate is "sharing" in a period when their link was clicked or brought someone in. */
export const isSharing = (r: Pick<AffiliateRow, "clicksPeriod" | "signupsPeriod">) => r.clicksPeriod > 0 || r.signupsPeriod > 0;

/** Members asked about in one Honest.Money member-check call (the hub accepts up to 1,000 rows). */
export const CODE_CHECK_BATCH = 500;

/**
 * Invite codes from a member-check answer, keyed by the Honest.Money member id we asked about.
 * A code counts only for an exact id match ("found"), an approved member, and a valid code
 * (the code is their Honest.Money username). Anything else — not found, matched by email,
 * different id, not approved — gives no code, so a code is never pinned on the wrong member.
 */
export function codesFromMemberCheck(askedIds: readonly string[], answer: unknown): Map<string, string> {
  const asked = new Set(askedIds);
  const out = new Map<string, string>();
  const results = (answer as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return out;
  for (const r of results as { result?: unknown; hmeId?: unknown; username?: unknown; status?: unknown }[]) {
    if (r?.result !== "found" || r.status !== "APPROVED" || typeof r.hmeId !== "string" || !asked.has(r.hmeId)) continue;
    const code = cleanCode(r.username);
    if (code) out.set(r.hmeId, code);
  }
  return out;
}

/**
 * What a member sees about their own invite link on Account → Referrals: totals only, for the
 * codes this member owns. Never names, balances, TSD held or trade amounts of the people they
 * brought in — those stay on Admin → Affiliates.
 */
export type MyReferralStats = {
  codes: string[];
  clicksAll: number; clicks30d: number;
  signupsAll: number; signups30d: number;
  setupLinked: number; setupDone: number; activeMembers: number;
  classSeats: number; classUsd: number;
  listings: number; listingUsd: number;
  plans: number; planUsd: number;
};
export function myReferralStats(rows: AffiliateRow[], ownerId: string): MyReferralStats {
  const mine = rows.filter((r) => r.ownerId === ownerId);
  const sum = (k: keyof AffiliateRow) => mine.reduce((t, r) => t + (Number(r[k]) || 0), 0);
  return {
    codes: mine.map((r) => r.code),
    clicksAll: sum("clicksAll"), clicks30d: sum("clicksPeriod"),
    signupsAll: sum("signupsAll"), signups30d: sum("signupsPeriod"),
    setupLinked: sum("setupLinked"), setupDone: sum("setupDone"), activeMembers: sum("activeMembers"),
    classSeats: sum("ignitePaid"), classUsd: sum("igniteUsd"),
    listings: sum("listingsPaid"), listingUsd: sum("listingUsd"),
    plans: sum("plansPaid"), planUsd: sum("planUsd"),
  };
}

/** Most people listed under "Who joined" on Account → Referrals (newest first). */
export const MAX_MY_REFERRALS_LISTED = 200;
export type MyReferral = { name: string; joinedAt: string; linkedWallet: boolean; setupDone: boolean };
/**
 * The people a member brought in, as that member may see them: username, when they joined,
 * whether they linked a wallet and finished the setup guide. Nothing about balances or trades.
 */
export function myReferralPeople(
  referrals: { user_id: string; recorded_at: string }[],
  profiles: { id: string; display_name: string | null; onboarding_status: string | null }[],
  linkedIds: Iterable<string>,
): MyReferral[] {
  const prof = new Map(profiles.map((p) => [p.id, p]));
  const linked = new Set(linkedIds);
  const seen = new Set<string>();
  return [...referrals]
    .sort((a, b) => b.recorded_at.localeCompare(a.recorded_at))
    .filter((r) => (seen.has(r.user_id) ? false : (seen.add(r.user_id), true)))
    .slice(0, MAX_MY_REFERRALS_LISTED)
    .map((r) => {
      const p = prof.get(r.user_id);
      return {
        name: p?.display_name?.trim() || "New member",
        joinedAt: r.recorded_at,
        linkedWallet: linked.has(r.user_id),
        setupDone: p?.onboarding_status === "done",
      };
    });
}
