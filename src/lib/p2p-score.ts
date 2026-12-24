/**
 * Which arbitration releases count against a P2P seller (pure, tested).
 *
 * QA-0144: a seller tapped Release, Seeds refused it by its own error, the seller asked the
 * team for help, and the team's release was then scored as a dispute the seller lost, with
 * the 11-hour wait counted as the seller's release speed. A release the seller asked for,
 * or one forced after a recorded Seeds error, is an ordinary completed sale; its waiting
 * time is Seeds' and is left out of the seller's speed.
 */
export type ScoredTrade = { seller_id: string; resolution: string | null; disputed_by?: string | null };

/** The team released for the seller's benefit: the seller opened the case, or Seeds recorded its own error. */
export function releasedForSeller(t: ScoredTrade, seedsErrorRelease: boolean): boolean {
  if (t.resolution !== "release_by_arbitration") return false;
  return seedsErrorRelease || (t.disputed_by != null && t.disputed_by === t.seller_id);
}

/** A dispute the seller lost: the team had to release against a seller who had not asked for it. */
export function sellerLostDispute(t: ScoredTrade, seedsErrorRelease: boolean): boolean {
  return t.resolution === "release_by_arbitration" && !releasedForSeller(t, seedsErrorRelease);
}
