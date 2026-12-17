// Pure rules for plans the Seeds team gives a member for free (tested in plan-grants.test.ts).
// The database functions admin_grant_plan / admin_end_plan_grant (0259) enforce the same rules in one locked step.
import { planById, planState, type PlanId } from "./plans";

/** Ready-made lengths on the admin page; 13 months matches what a paid year gives. */
export const GRANT_LENGTHS = [
  { months: 1, label: "1 month" },
  { months: 3, label: "3 months" },
  { months: 13, label: "13 months (same as a paid year)" },
] as const;
export const GRANT_MAX_YEARS = 10;
export const GRANT_NOTE_MAX = 300;

/** The end date for a gift of this many calendar months from now (Jan 31 + 1 month = the last day of February). */
export function grantUntil(months: number, nowMs = Date.now()): string {
  const d = new Date(nowMs);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString();
}

export type GrantResult = "ok" | "not_admin" | "bad_plan" | "bad_date" | "no_member" | "higher_plan" | "already_longer" | "would_cut_short" | "not_free";

export const GRANT_MESSAGES: Record<GrantResult, string> = {
  ok: "Done.",
  not_admin: "Only admins can give a plan.",
  bad_plan: "Choose Starter or Pro.",
  bad_date: `Choose an end date in the future, no more than ${GRANT_MAX_YEARS} years away.`,
  no_member: "That account doesn't exist or is closed.",
  higher_plan: "This member is already on a higher plan. Nothing was changed.",
  already_longer: "This member already has that plan for at least that long. Nothing was changed.",
  would_cut_short: "This member's current plan runs past that date, so the gift would cost them time they already have. Choose a later end date.",
  not_free: "This plan isn't a free one from the team any more (it ended, or a payment was added). Nothing was changed.",
};
export const grantResultMessage = (code: string) => GRANT_MESSAGES[code as GrantResult] ?? "Couldn't change the plan. Try again.";

type Held = { plan: string; paid_until: string } | null | undefined;

/** Why a gift would be refused, or null. Mirrors admin_grant_plan. */
export function grantProblem(held: Held, plan: string, untilIso: string, nowMs = Date.now()): Exclude<GrantResult, "ok" | "not_admin" | "no_member" | "not_free"> | null {
  const want = planById(plan);
  if (!want || plan === "plus") return "bad_plan";
  const until = new Date(untilIso).getTime();
  const max = new Date(nowMs);
  max.setUTCFullYear(max.getUTCFullYear() + GRANT_MAX_YEARS);
  if (!Number.isFinite(until) || until <= nowMs || until > max.getTime()) return "bad_date";
  const cur = held && planState(held, nowMs) === "active" ? planById(held.plan) : null;
  if (!cur || !held) return null;
  if (cur.rank > want.rank) return "higher_plan";
  if (new Date(held.paid_until).getTime() >= until) return cur.rank === want.rank ? "already_longer" : "would_cut_short";
  return null;
}

/** Is the member's plan right now exactly a gift from the team (no payment has changed it since)? Mirrors admin_end_plan_grant. */
export function isFreePlan(held: Held, lastEvent: { action: string; plan: string; paid_until: string } | null | undefined, nowMs = Date.now()): boolean {
  if (!held || !lastEvent || lastEvent.action !== "grant") return false;
  const until = new Date(held.paid_until).getTime();
  return held.plan === lastEvent.plan && until === new Date(lastEvent.paid_until).getTime() && until > nowMs;
}

export const GRANT_PLANS: readonly PlanId[] = ["pro", "starter"];
