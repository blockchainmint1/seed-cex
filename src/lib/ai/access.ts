/** Availability never replaces the owner's per-plan opt-in or approval. */
export function realBuyingAvailable(p: { tester: boolean; membersOn: boolean; testersOn: boolean }): boolean {
  return p.tester ? p.testersOn : p.membersOn;
}

/** The two admin switches as stored: ai_settings.execution_enabled (members) and admin_execution_enabled (testers and admins). */
export type BuyingSwitchChange = { testerExecution?: boolean | undefined; memberExecution?: boolean | undefined; stopAll?: boolean | undefined };

/**
 * SEEDS-002: the columns one settings save writes. Each group switch changes only its own group;
 * "stop for everyone" always turns both off, whatever else the request carried.
 */
export function buyingSwitchPatch(c: BuyingSwitchChange): { admin_execution_enabled?: boolean; execution_enabled?: boolean } {
  if (c.stopAll) return { admin_execution_enabled: false, execution_enabled: false };
  return {
    ...(c.testerExecution === undefined ? {} : { admin_execution_enabled: c.testerExecution }),
    ...(c.memberExecution === undefined ? {} : { execution_enabled: c.memberExecution }),
  };
}

/** What the account page shows in its "Buying" tile: always the viewer's own effective state. */
export function buyingTileText(p: { available: boolean; livePlans: number; realPlans: number }): string {
  return p.available ? `Real on ${p.realPlans} of ${p.livePlans}` : "Paper only";
}

export const COMPETITION_MIN_COMMIT_TSD = 100;

/** Qualification is per live, real-buying basket; performance still uses finished plan trades only. */
export function competitionQualified(p: { status: string; execute: boolean; commitTsd: number; mode: string }): boolean {
  return p.status === "locked" && p.execute && p.mode === "basket" && Number.isFinite(p.commitTsd) && p.commitTsd >= COMPETITION_MIN_COMMIT_TSD;
}