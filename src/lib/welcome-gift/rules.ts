/** Seeds-owned gifts, never a withdrawal from a member's pocket. */
export const WELCOME_GIFT_TXC = 1;
export const WELCOME_GIFT_SATS = 100_000_000;
/** Change only after independent review of the dedicated-wallet sender. */
export const WELCOME_GIFT_REVIEWED = false;
export const GIFT_KEY_SETTING = "SEEDS_GIFT_KMS_KEY_TXC";

export function giftSendingAllowed(p: { reviewed: boolean; configured: boolean; enabled: boolean; dailyBudgetTxc: number }): boolean {
  return p.reviewed && p.configured && p.enabled && Number.isSafeInteger(p.dailyBudgetTxc) && p.dailyBudgetTxc > 0;
}

export function giftSettingsProblem(enabled: boolean, budget: number, reviewed: boolean, configured: boolean): string | null {
  if (!Number.isSafeInteger(budget) || budget < 0 || budget > 2_147_483_647) return "Enter a whole-number daily gift budget, zero or above.";
  if (enabled && !reviewed) return "Automatic TXC gifts are awaiting independent security review.";
  if (enabled && !configured) return "Set up the dedicated gift wallet first.";
  if (enabled && budget === 0) return "Set a positive daily gift budget before turning gifts on.";
  return null;
}

export type GiftReviewAction = "rebroadcast" | "cancel";
/** Mirrors resolve_txc_gift_review (migration 0149): signed gifts can only resend their saved bytes; never-signed gifts can only be cancelled. */
export const STUCK_SIGNING_MS = 30 * 60_000;
export function giftReviewActions(p: { status: string; signed: boolean; claimedAtMs: number | null; nowMs: number }): GiftReviewAction[] {
  const stuck = p.status === "needs_review" || (p.status === "signing" && p.claimedAtMs !== null && p.nowMs - p.claimedAtMs > STUCK_SIGNING_MS);
  if (!stuck) return [];
  if (p.signed) return p.status === "needs_review" ? ["rebroadcast"] : [];
  return ["cancel"];
}

export type GiftRow = {
  id: string; member: string; address: string; status: string;
  txid: string | null; note: string | null; at: string; actions: GiftReviewAction[];
};
export type GiftWalletStatus = {
  reviewed: boolean; configured: boolean; enabled: boolean; dailyBudgetTxc: number;
  address: string | null; balanceTxc: number | null; walletNote: string | null;
  pending: number; confirmed: number; needsReview: number; recent: GiftRow[];
};