import { freshTwoFactor, type SessionClaims } from "./two-factor";

/** Bobby, Dec 16: one admin enters a new authenticator code for this exact emergency ruling. */
export const P2P_EMERGENCY_CODE_MAX_AGE_SEC = 2 * 60;
/** Continuation's legacy-label guard depends on asset being present in every application read. */
export const P2P_RELEASE_ATTEMPT_COLS = "id, status, txid, error, meta, expires_at, asset";

export type P2pReleaseAttempt = {
  id: string;
  status: string;
  txid?: string | null;
  error?: string | null;
  meta?: unknown;
  expires_at?: string;
  asset?: string;
};

export type P2pEmergencyState =
  | { available: true; sourceApprovalId: string; systemError: string }
  | { available: false; reason: string };

/**
 * Only faults in Seeds' own payment machinery qualify. Member setup, balance,
 * destination, Telegram and network-fee problems never become a reason to
 * override the seller. New error wording fails closed until it is classified.
 */
export function isP2pSeedsSystemError(error: string | null | undefined): boolean {
  const e = error?.trim() ?? "";
  if (!e) return false;
  if (e === "Invalid capacity reservation") return true;
  if (e === "Every pocket payment needs its own capacity reservation. Nothing was sent.")
    return true;
  if (e === "Exchange capacity needs its fenced worker claim. Nothing was sent.") return true;
  if (e === "Couldn't save the payment reference. Nothing more was sent.") return true;
  if (e === "The payment reference could not be verified. Nothing more was sent.") return true;
  return (
    /^Failed query:/i.test(e) ||
    /^permission denied for (function|table|schema)/i.test(e) ||
    /^relation "[^"]+" does not exist$/i.test(e) ||
    /^column .+ does not exist$/i.test(e) ||
    /^function .+ does not exist$/i.test(e) ||
    /^Couldn't (save|record) the (signed payment|payment reference)/i.test(e)
  );
}

/** Payment truth outranks a newer rejected request; otherwise a live approval may proceed. */
export function p2pStatusAttempt<T extends P2pReleaseAttempt>(
  attempts: T[],
  nowMs = Date.now(),
): T | null {
  return (
    attempts.find((a) => Boolean(a.txid)) ??
    attempts.find((a) => a.status === "used" && !a.error) ??
    attempts.find(
      (a) => a.status === "approved" && (!a.expires_at || Date.parse(a.expires_at) > nowMs),
    ) ??
    attempts[0] ??
    null
  );
}

/** The actual sender must be the exact pocket and terms authorized by the locked claim. */
export function p2pExecutionProblem(
  a: {
    user_id: string;
    link_id: string;
    leg: string;
    asset: string;
    amount: number;
    from_address: string;
    to_address: string;
  },
  sender: { linkId: string; address: string },
  expected: { sellerId: string; leg: string; asset: string; amount: number; to: string },
): string | null {
  const matches =
    a.user_id === expected.sellerId &&
    a.link_id === sender.linkId &&
    a.from_address === sender.address &&
    a.leg === expected.leg &&
    a.asset === expected.asset &&
    Math.abs(a.amount - expected.amount) <= 1e-8 &&
    a.to_address === expected.to;
  return matches
    ? null
    : "The approved pocket or release terms changed. Nothing was sent by this request.";
}

/** Newest attempts first. A recorded txid or an unfinished claim always wins. */
export function p2pEmergencyState(attempts: P2pReleaseAttempt[]): P2pEmergencyState {
  if (attempts.some((a) => a.txid)) {
    return {
      available: false,
      reason: "A release transaction is already recorded. Seeds will not create another payment.",
    };
  }
  if (attempts.some((a) => a.status === "used" && !a.error)) {
    return { available: false, reason: "A release is already in progress." };
  }
  const source = attempts.find(
    (a) => a.status === "used" && !a.txid && isP2pSeedsSystemError(a.error),
  );
  if (!source) {
    return {
      available: false,
      reason: "Emergency release is available only after a recorded Seeds technical failure.",
    };
  }
  return { available: true, sourceApprovalId: source.id, systemError: source.error! };
}

export function p2pEmergencyCodeProblem(
  claims: SessionClaims | null | undefined,
  nowSec: number,
): string | null {
  return freshTwoFactor(claims, nowSec, P2P_EMERGENCY_CODE_MAX_AGE_SEC)
    ? null
    : "Enter a new 6-digit code from your authenticator app for this emergency release.";
}

export function isP2pEmergencyApproval(a: P2pReleaseAttempt): boolean {
  const meta = a.meta && typeof a.meta === "object" ? (a.meta as Record<string, unknown>) : {};
  return typeof meta["forced_by_admin"] === "string";
}

/** An emergency approval with no unresolved send can be replaced by a fresh admin ruling. */
export function p2pEmergencyApprovalActive(a: P2pReleaseAttempt): boolean {
  return (
    isP2pEmergencyApproval(a) &&
    (Boolean(a.txid) ||
      a.status === "pending" ||
      a.status === "approved" ||
      (a.status === "used" && !a.error))
  );
}
