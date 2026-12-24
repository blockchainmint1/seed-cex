/**
 * HME Sentinel receiving side: pure rules, tested in pause.test.ts.
 *
 * Sentinel cuts Seeds off from its AWS keys in AWS itself. Seeds is told by a signed notice.
 * Two things follow here and nothing else:
 *   1. each notice is recorded once (application + cutoff id + notice type), so a repeated
 *      delivery neither messages the team twice nor pauses twice;
 *   2. a recorded notice pauses new orders, matching and every action that would spend from a
 *      trading pocket (sends, swaps, withdrawals, loans, sales) until an admin lifts the pause.
 * Seeds never un-pauses itself: Sentinel sends no "all clear" notice, by design.
 */
import type { SentinelNotice } from "@/lib/aws-alarm/sentinel";

export const SENTINEL_APP = "seeds";

/** What the member reads when an order is refused. No detail an attacker could use. */
export const SENTINEL_PAUSE_MESSAGE =
  "Trading is paused while the Seeds team checks a security alert. Nothing was placed, and your coins stay in your wallet. Please try again later.";

/** Shown when Seeds cannot read whether trading is paused: it refuses rather than guess. */
export const SENTINEL_PAUSE_UNKNOWN =
  "Seeds couldn't confirm that trading is open right now, so nothing was placed. Please try again in a minute.";

export type OpenPause = { incidentId: string; noticeType: SentinelNotice["type"]; pausedAt: string };

/** The refusal for a new order or a match, or null when trading is open. A failed read refuses. */
export function pauseProblem(read: { ok: true; open: OpenPause[] } | { ok: false }): string | null {
  if (!read.ok) return SENTINEL_PAUSE_UNKNOWN;
  return read.open.length ? SENTINEL_PAUSE_MESSAGE : null;
}

/** What the member reads when a send, swap, withdrawal, loan or sale is refused. */
export const SENTINEL_SPEND_PAUSE_MESSAGE =
  "Sends, swaps and trading are paused while the Seeds team checks a security alert. Nothing was done, and your coins stay in your wallet. Please try again later.";

export const SENTINEL_SPEND_PAUSE_UNKNOWN =
  "Seeds couldn't confirm that sending is open right now, so nothing was done. Please try again in a minute.";

/** The refusal for anything that would spend from a trading pocket, or null when open. A failed read refuses. */
export function spendPauseProblem(read: { ok: true; open: OpenPause[] } | { ok: false }): string | null {
  if (!read.ok) return SENTINEL_SPEND_PAUSE_UNKNOWN;
  return read.open.length ? SENTINEL_SPEND_PAUSE_MESSAGE : null;
}

export type RecordOutcome = "relay" | "busy" | "done";
export type RelayStep =
  /** Send the team message now; reply 200 only once it was sent and marked. */
  | { send: true; markAfter: boolean; okStatus: 200; failStatus: 503 }
  /** Send nothing; reply with this status. */
  | { send: false; status: 200 | 503 };

/**
 * What the alarm page does with a verified Sentinel notice, from what recording it returned.
 * A 503 makes Amazon SNS deliver again, so a notice is never dropped because one attempt failed.
 *   relay → this delivery sends the message
 *   busy  → another delivery is sending it; ask for another delivery in case that one fails
 *   done  → already sent
 *   null  → recording failed: the team is still told (a cutoff must never be silent), unmarked,
 *           and SNS is asked to deliver again so the pause gets recorded
 */
export function relayStep(outcome: RecordOutcome | null): RelayStep {
  if (outcome === "done") return { send: false, status: 200 };
  if (outcome === "busy") return { send: false, status: 503 };
  if (outcome === "relay") return { send: true, markAfter: true, okStatus: 200, failStatus: 503 };
  return { send: true, markAfter: false, okStatus: 200, failStatus: 503 };
}

/** An admin's reason for lifting the pause: required, so the record says why trading reopened. */
export function liftNoteProblem(note: string): string | null {
  const n = note.trim();
  if (n.length < 10) return "Say why it is safe to trade again (at least 10 characters).";
  if (n.length > 500) return "Keep the reason under 500 characters.";
  return null;
}
