/** Timing rules for the P2P miner pickaxe lookup (pure, tested). Audit MB1: the marketplace must not hang on Honest.Money. */

/** Longest a marketplace, seller or trade page waits for badges before showing without them. */
export const MINER_BADGE_WAIT_MS = 1_500;
/** Longest one Honest.Money request may run. */
export const MINER_BADGE_FETCH_MS = 4_000;
/** After a failed lookup, no new lookup starts for this long. */
export const MINER_BADGE_DOWN_MS = 2 * 60_000;

export function minerLookupPaused(now: number, downUntil: number): boolean {
  return now < downUntil;
}
