// Pure rules for the miner gift (tested in miner-gift.test.ts): Bobby, Dec 17 2026 — any Honest.Money miner with
// 100+ MH/s across TXC, ISK and ZCU together gets one free month of Seeds Pro, once.
export const MINER_GIFT_MIN_MHS = 100;
export const MINER_GIFT_MONTHS = 1;
export const MINER_GIFT_PLAN = "pro" as const;
/** Stored on the permanent free-plan record; also how a member's earlier miner gift is recognised. Never holds a hash amount. */
export const MINER_GIFT_NOTE = "Miner gift: 100+ MH/s, one free month of Pro";

/**
 * A member's total recorded hash (MH/s, every coin added up) from Honest.Money's POST /api/public/hme/members/mining
 * answer, or null when Honest.Money gave no usable number for them. A missing answer is never treated as zero or as hash.
 */
export function minerTotalMhs(hmeId: string, answer: unknown): number | null {
  const a = answer as { ok?: unknown; results?: unknown } | null;
  if (!a || a.ok !== true || !Array.isArray(a.results)) return null;
  const r = a.results.find((x) => (x as { hmeId?: unknown } | null)?.hmeId === hmeId) as { found?: unknown; totalMhs?: unknown } | undefined;
  if (!r || r.found !== true || typeof r.totalMhs !== "number" || !Number.isFinite(r.totalMhs) || r.totalMhs < 0) return null;
  return r.totalMhs;
}

export const qualifiesForMinerGift = (totalMhs: number | null | undefined): boolean =>
  typeof totalMhs === "number" && Number.isFinite(totalMhs) && totalMhs >= MINER_GIFT_MIN_MHS;

/** Has this member's record already got a miner gift? (Ended ones count too: the gift is once per member.) */
export const hadMinerGift = (events: readonly { action: string; note: string | null }[]): boolean =>
  events.some((e) => e.action === "grant" && e.note === MINER_GIFT_NOTE);

export type MinerGiftSummary = {
  /** Honest.Money members Seeds asked about in this run (those who already had the gift are not asked again). */ checked: number;
  /** Of those, how many have 100+ MH/s. */ qualified: number;
  /** Given the free month in this run. */ given: number;
  /** Had their miner gift before this run. */ alreadyGiven: number;
  /** Left for the next run because one run asks about a limited number of members. */ notChecked: number;
  /** Already on Pro for at least as long (paid or gifted), so nothing was changed. */ alreadyCovered: number;
  /** Honest.Money gave no answer for them this time; run again later. */ unanswered: number;
  until: string;
};

export function minerGiftMessage(s: MinerGiftSummary): string {
  const parts = [`${s.given} miner${s.given === 1 ? "" : "s"} got Seeds Pro free until ${s.until.slice(0, 10)}.`];
  parts.push(`${s.qualified} of the ${s.checked} Honest.Money members checked have ${MINER_GIFT_MIN_MHS}+ MH/s.`);
  if (s.alreadyGiven) parts.push(`${s.alreadyGiven} had their free month before.`);
  if (s.notChecked) parts.push(`${s.notChecked} more members weren't checked this time; press again.`);
  if (s.alreadyCovered) parts.push(`${s.alreadyCovered} already have Pro for longer.`);
  if (s.unanswered) parts.push(`Honest.Money gave no answer for ${s.unanswered}; run this again later.`);
  return parts.join(" ");
}
