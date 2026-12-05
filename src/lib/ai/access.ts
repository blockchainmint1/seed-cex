/** Availability never replaces the owner's per-plan opt-in or approval. */
export function realBuyingAvailable(p: { tester: boolean; membersOn: boolean; testersOn: boolean }): boolean {
  return p.tester ? p.testersOn : p.membersOn;
}

export const COMPETITION_MIN_COMMIT_TSD = 100;

/** Qualification is per live, real-buying basket; performance still uses finished plan trades only. */
export function competitionQualified(p: { status: string; execute: boolean; commitTsd: number; mode: string }): boolean {
  return p.status === "locked" && p.execute && p.mode === "basket" && Number.isFinite(p.commitTsd) && p.commitTsd >= COMPETITION_MIN_COMMIT_TSD;
}