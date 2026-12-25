import { pathState } from "@/lib/paths/state";
// Pure rules for paid member plans, their reminders and the P2P buy link (tested in plans.test.ts).
// Prices, periods and access all come from here; payment state never comes from the browser.

export type PlanId = "starter" | "pro";
export type Term = "month" | "year";

/** live = works today; planned = drafted, not switched on yet (shown under "Planned"). */
export type Plan = { id: PlanId; name: string; monthlyUsd: number; rank: number; tagline: string; live: string[]; benefits: string[] };

/** Seeds Free: what every member has without paying (Bobby, Dec 17 2026: three plans, Free / Starter / Pro). */
export const FREE_PLAN = {
  name: "Free", tagline: "Everything you need to hold, trade and buy.",
  live: [
    "Trading, ordinary swaps, deposits and withdrawals with no Seeds fee",
    "Buy from or sell to any offer on the P2P marketplace",
    "Your own wallet: Seeds never holds your coins",
  ],
} as const;

/**
 * Planned benefits are a draft from the Dec 13 plan discussion for Bobby to edit (Dec 17). Only the `live` lines are
 * switched on by a plan today; the Billing page labels the rest as planned (BENEFITS_ARE_DRAFT).
 */
export const PLANS: readonly Plan[] = [
  {
    id: "starter", name: "Starter", monthlyUsd: 9, rank: 1, tagline: "For members who trade every week.",
    live: [],
    benefits: [
      "Backup swap routes when the usual route is paused",
      "An alert when a paused route opens again, with a fresh quote one tap away",
      "More price and portfolio alerts",
      "More watchlists and practice Seeds AI plans",
      "Full activity exports for your records",
      "A monthly report of your routes and what each one cost",
    ],
  },
  {
    id: "pro", name: "Pro", monthlyUsd: 99, rank: 2, tagline: "For members who sell on the P2P marketplace.",
    live: [
      "Post your own sell and buy offers on the P2P marketplace",
      "Set your own price, limits and payment methods; Seeds takes no cut of your trades",
      "Your offers appear in the partner feed that other apps show their customers",
    ],
    benefits: [
      "Everything in Starter",
      "Expert routes: multi-step swaps, with cheapest or fastest your choice",
      "More live Seeds AI plans and side-by-side strategy comparisons",
      "Recurring buys and price-triggered orders as they launch, each still approved by you",
      "Higher API allowances",
      "Priority support",
    ],
  },
];
/** True while the planned benefit lists are a draft and not switched on by a plan. */
export const BENEFITS_ARE_DRAFT = true;
export const PLAN_IDS = PLANS.map((p) => p.id);
export const TERMS: readonly Term[] = ["month", "year"];

/** "plus" is the Starter plan's name before Dec 17 2026; rows stored under it still count as Starter. */
export const planById = (id: string | null | undefined): Plan | null => PLANS.find((p) => p.id === (id === "plus" ? "starter" : id)) ?? null;

/** A year up front is not discounted: the member pays twelve months and gets thirteen (Bobby, Dec 17 2026). */
export const YEARLY_PAID_MONTHS = 12;
export const YEARLY_MONTHS = 13;
/** Months of plan one checkout pays for. Stored on the checkout row; the database extends the plan by exactly this. */
export const planMonths = (term: Term) => (term === "year" ? YEARLY_MONTHS : 1);
/** Paid features keep working this long after the paid-until date while reminders continue (Bobby, Dec 13 2026). */
export const GRACE_DAYS = 3;
export const CHECKOUT_MINUTES = 60;

const cents = (n: number) => Math.round(n * 100) / 100;

/** What one checkout charges, in dollars. */
export function planPrice(id: PlanId, term: Term): number {
  const p = planById(id);
  if (!p) throw new Error("Unknown plan");
  return term === "year" ? cents(p.monthlyUsd * YEARLY_PAID_MONTHS) : p.monthlyUsd;
}

/** Who can buy each plan today. Pro is open to everyone; Starter waits until its benefits work (Bobby, Dec 17 2026). Not opened at the Dec 25 launch: Starter has no live benefit yet, so selling it would charge members for nothing. */
export type SaleStage = "closed" | "testers" | "everyone";
export const planSaleStage = (id: PlanId): SaleStage => {
  if (id === "pro") return "everyone";
  const s = pathState("plan_starter");
  return s === "open" ? "everyone" : s === "testers" ? "testers" : "closed";
};
/** May this caller buy the plan? */
export const planOpenTo = (id: PlanId, tester: boolean): boolean => {
  const s = planSaleStage(id);
  return s === "everyone" || (s === "testers" && tester);
};

/** Posting a P2P sell or buy offer needs this plan (Bobby, Dec 17 2026: nobody sells without Pro). Taking an offer stays free. */
export const P2P_LISTING_PLAN: PlanId = "pro";
export const P2P_LISTING_PROBLEM = "Posting P2P offers needs Seeds Pro. Join Pro in Account → Billing, then come back to post your offer.";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ROW_ID = new RegExp(`^${UUID}$`, "i");
/** Only a checkout id supplied by NectarPay's return link may trigger a fresh payment-status check. */
export function returnedPlanCheckoutId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.toLowerCase();
  return ROW_ID.test(id) ? id : null;
}
/** NectarPay order id for one plan checkout row. */
export const planOrderId = (rowId: string) => `plan-${rowId}`;
export function planRowFromOrderId(orderId: string | null | undefined): string | null {
  const m = new RegExp(`^plan-(${UUID})$`, "i").exec(orderId ?? "");
  return m ? m[1]!.toLowerCase() : null;
}

/** NectarPay says this invoice is paid in full for this checkout row. */
export function planInvoicePaid(
  inv: { id: string; status: string; fiat_amount: number | string; order_id?: string | null },
  row: { id: string; amount_usd: number | string; invoice_id: string | null },
): boolean {
  return ["confirmed", "overpaid"].includes(inv.status)
    && inv.id === row.invoice_id
    && Number(inv.fiat_amount) >= Number(row.amount_usd) - 0.005
    && planRowFromOrderId(inv.order_id) === row.id.toLowerCase();
}

export const checkoutStillOpen = (expiresAt: string | null | undefined, nowMs = Date.now()) =>
  !!expiresAt && new Date(expiresAt).getTime() > nowMs + 60_000;

export type PlanState = "none" | "active" | "grace" | "ended";
export type Held = { plan: string; paid_until: string } | null | undefined;

/** active = paid up; grace = up to GRACE_DAYS past due, features still on; ended = paused. */
export function planState(held: Held, nowMs = Date.now()): PlanState {
  if (!held || !planById(held.plan)) return "none";
  const until = new Date(held.paid_until).getTime();
  if (!Number.isFinite(until)) return "none";
  if (nowMs < until) return "active";
  return nowMs < until + GRACE_DAYS * 86_400_000 ? "grace" : "ended";
}

/** The plan whose features are on right now (active or in grace), else null. */
export function activePlan(held: Held, nowMs = Date.now()): Plan | null {
  const s = planState(held, nowMs);
  return s === "active" || s === "grace" ? planById(held!.plan) : null;
}
/** Does this member currently have at least this plan? */
export const hasPlan = (held: Held, atLeast: PlanId, nowMs = Date.now()) =>
  (activePlan(held, nowMs)?.rank ?? 0) >= (planById(atLeast)?.rank ?? 99);
/** May this member's P2P offers be posted and shown right now? Stays true through the grace days. */
export const canListP2p = (held: Held, nowMs = Date.now()) => hasPlan(held, P2P_LISTING_PLAN, nowMs);

/** Why this member can't buy this plan now, or null. A lower plan can't replace a paid-up higher one. */
export function purchaseBlock(held: Held, want: PlanId, nowMs = Date.now()): string | null {
  const w = planById(want);
  if (!w) return "That plan doesn't exist.";
  if (!held || planState(held, nowMs) !== "active") return null;
  const cur = planById(held.plan);
  if (cur && cur.rank > w.rank) {
    return `You're on ${cur.name} until ${new Date(held.paid_until).toISOString().slice(0, 10)}. You can switch to ${w.name} once it ends.`;
  }
  return null;
}

/** What buying does: start a plan, add time to the same plan, or upgrade from today. */
export function purchaseKind(held: Held, want: PlanId, nowMs = Date.now()): "start" | "extend" | "upgrade" {
  if (!held || planState(held, nowMs) !== "active") return "start";
  return held.plan === want ? "extend" : "upgrade";
}

/**
 * Reminder stages, each sent once per paid-until date:
 * 1 = five days before, 2 = one day before, 3 = due today (grace started), 4 = paused.
 */
export const REMINDER_DAYS_BEFORE = [5, 1] as const;
export function reminderStage(paidUntil: string, nowMs = Date.now()): 0 | 1 | 2 | 3 | 4 {
  const until = new Date(paidUntil).getTime();
  if (!Number.isFinite(until)) return 0;
  const day = 86_400_000;
  if (nowMs >= until + GRACE_DAYS * day) return 4;
  if (nowMs >= until) return 3;
  if (nowMs >= until - REMINDER_DAYS_BEFORE[1] * day) return 2;
  if (nowMs >= until - REMINDER_DAYS_BEFORE[0] * day) return 1;
  return 0;
}
/** Paused long ago: say nothing (the member has moved on). */
export const REMINDER_STALE_DAYS = 10;
export function reminderDue(row: { paid_until: string; reminder_stage: number }, nowMs = Date.now()): 0 | 1 | 2 | 3 | 4 {
  const stage = reminderStage(row.paid_until, nowMs);
  if (stage <= row.reminder_stage) return 0;
  if (nowMs > new Date(row.paid_until).getTime() + REMINDER_STALE_DAYS * 86_400_000) return 0;
  return stage;
}

/** Starter bundles live in bundles.ts. This is the link for buying TSD from a member on the P2P marketplace instead. */
export const TOPUP_ASSET = "TSD" as const;
/** Search for a P2P marketplace link with a dollar amount filled in. */
export const topupSearch = (usd: number) => ({ asset: TOPUP_ASSET, spend: usd });
/** Reads ?spend= on /p2p: whole dollars from 1 to 100,000, else nothing. */
export function parseSpend(v: unknown): number | undefined {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d{1,6}$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 100_000 ? n : undefined;
}

export const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
export const termLabel = (t: Term) => (t === "year" ? `${YEARLY_MONTHS} months` : "1 month");
