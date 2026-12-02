// "Move this wallet's link to my account" (HME Wallet move_link). Pure rules, tested in move-link-rules.test.ts.

/** The exact line HME Wallet signs to ask for a move (matches HME Wallet's MOVE_LINK_LINE). */
export const MOVE_LINK_LINE = "End this wallet's link with any other account on this site and link it to this one.";
export const MOVE_COOLDOWN_HOURS = 24;

export type OldAccountActivity = {
  swapsRunning: number;      // swaps / one-tap routes part-way through
  tradesSettling: number;    // exchange matches still settling or disputed
  p2pRunning: number;        // matched P2P deals not finished
  loansOpen: number;         // Seeds Lend loans not closed
  withdrawalsRunning: number;
};

/** Something on the old account that can't be stopped safely blocks the move. Open orders and
 *  waiting approvals don't block: they are cancelled by the move. */
export function moveBlockProblem(a: OldAccountActivity): string | null {
  const busy: string[] = [];
  if (a.swapsRunning > 0) busy.push("a swap that's still running");
  if (a.tradesSettling > 0) busy.push("an exchange trade that's still settling");
  if (a.p2pRunning > 0) busy.push("a P2P deal that's still open");
  if (a.loansOpen > 0) busy.push("an open loan");
  if (a.withdrawalsRunning > 0) busy.push("a withdrawal on its way");
  if (!busy.length) return null;
  return `This wallet's other Seeds account has ${busy.join(", ")}. The link can move once that finishes — try again later.`;
}

/** One move per wallet per day, so a wallet can't be flipped back and forth. */
export function moveCooldownProblem(lastMovedAt: string | null, now: Date): string | null {
  if (!lastMovedAt) return null;
  const until = new Date(lastMovedAt).getTime() + MOVE_COOLDOWN_HOURS * 3600_000;
  return until > now.getTime() ? "This wallet's link was moved in the last 24 hours. Try again tomorrow." : null;
}

/** A move only counts when the request asks for it AND the signed message carries the exact line. */
export function moveRequested(moveLink: unknown): boolean {
  return moveLink === true;
}
