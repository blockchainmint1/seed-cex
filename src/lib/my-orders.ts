/**
 * Which of my orders the trade and activity screens receive (QA-0139).
 *
 * Every order still on the book is always included, however old it is, so a
 * member can find and cancel it; finished orders are only the newest few.
 * Nothing here moves money: it only decides which rows are listed.
 */

/** How many finished (filled or cancelled) orders the history shows. */
export const RECENT_ORDER_LIMIT = 100;
/** Upper bound on resting orders read in one go. */
export const OPEN_ORDER_LIMIT = 1000;

type Listed = { id: string; created_at: string };

/** Resting orders first-class, then the newest others; one row per order, newest first. */
export function mergeMyOrders<T extends Listed>(resting: T[], recent: T[]): T[] {
  const byId = new Map<string, T>();
  for (const o of recent) byId.set(o.id, o);
  // The resting read wins: it is the one that decides what can be cancelled.
  for (const o of resting) byId.set(o.id, o);
  return [...byId.values()].sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
}
