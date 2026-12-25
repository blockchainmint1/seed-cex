/**
 * Pure lifecycle rules for a token launch that is already signed and broadcast.
 * Nothing here touches the database, the node or a key.
 */

/**
 * How long a launch's saved transaction may stay unknown to the network before the
 * launch is called lost. Until then the worker keeps rebroadcasting the same bytes.
 * Agent-chosen: long enough that a node restart, mempool flush or reorg cannot
 * wrongly fail a live launch, short enough that a member's one open launch slot and
 * fee reservation are freed the same day.
 */
export const TOKEN_LAUNCH_LOST_TX_MS = 6 * 3_600_000;

export type LostTxDecision = "rebroadcast" | "wait" | "fail";

/**
 * Decide what to do when the node answers that it has never seen a launch's transaction.
 *
 * - `wait` - the node can still see the raw transaction somewhere, so nothing is lost
 *   and nothing new is broadcast.
 * - `fail` - the transaction has been unknown for the whole cap, or the row has no
 *   readable send time, so the launch is closed instead of being rebroadcast forever.
 * - `rebroadcast` - the transaction is unknown but still inside the cap.
 */
export function launchLostTxDecision(input: {
  /** The node answered that it can still see the raw transaction (mempool or a block). */
  rawTxKnown: boolean;
  /** When the worker first put this launch in `sent`, or null when the row cannot say. */
  sentAt: string | null;
  /** Current clock in milliseconds. */
  now: number;
}): LostTxDecision {
  if (input.rawTxKnown) return "wait";
  const sent = input.sentAt ? Date.parse(input.sentAt) : Number.NaN;
  if (Number.isNaN(sent) || input.now - sent >= TOKEN_LAUNCH_LOST_TX_MS) return "fail";
  return "rebroadcast";
}

/** Launch switch for Omni token launches. Opened to all members Dec 25 2026 (Bobby: the beta is over). Set to true to close them to everyone but admins and the early-access group. */
export const TOKEN_LAUNCH_TESTERS_ONLY = false;
export const TOKEN_LAUNCH_CLOSED = "Token launching isn't open to all members right now.";
/** May this account start a launch (and upload a token image)? */
export const tokenLaunchOpenTo = (tester: boolean): boolean => tester || !TOKEN_LAUNCH_TESTERS_ONLY;
