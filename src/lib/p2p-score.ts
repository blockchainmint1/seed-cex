/**
 * Which arbitration releases count against a P2P seller (pure, tested).
 *
 * QA-0144: a seller tapped Release, Seeds refused it by its own error, the seller asked the
 * team for help, and the team's release was then scored as a dispute the seller lost, with
 * the 11-hour wait counted as the seller's release speed.
 *
 * Audit SC1: inferring that from who opened the case let any seller keep a clean score by
 * always being the one who opens the dispute. The admin who closes the case now records
 * whom the release was for, on the trade itself, and that ruling decides. Cases closed
 * before the field existed fall back to the evidence on the trade, so no past score changes.
 */
export type ScoredTrade = {
  seller_id: string;
  resolution: string | null;
  disputed_by?: string | null;
  /** The admin's ruling when the team closed the case with a release; null = recorded before it existed. */
  release_for_seller?: boolean | null;
};

/** The team released for the seller's benefit. */
export function releasedForSeller(t: ScoredTrade): boolean {
  if (t.resolution !== "release_by_arbitration") return false;
  // The admin recorded the ruling when they closed the case: that decides.
  if (t.release_for_seller != null) return t.release_for_seller;
  // Closed before the ruling field existed: fall back to the evidence on the trade.
  return t.disputed_by != null && t.disputed_by === t.seller_id;
}

/** A dispute the seller lost: the team released against a seller who had not asked for it. */
export function sellerLostDispute(t: ScoredTrade): boolean {
  return t.resolution === "release_by_arbitration" && !releasedForSeller(t);
}
