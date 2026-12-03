// "Close my account" rules (Bobby, Dec 3 2026). Pure, tested, no I/O.
import type { OldAccountActivity } from "@/lib/move-link-rules";

/** The member types this exactly before Seeds closes anything. */
export const CLOSE_PHRASE = "CLOSE MY ACCOUNT";

export function phraseOk(typed: string): boolean {
  return typed.trim().toUpperCase() === CLOSE_PHRASE;
}

/** Things that can't be stopped safely block closing; open orders are cancelled instead. */
export function closeBlockProblem(a: OldAccountActivity): string | null {
  const busy: string[] = [];
  if (a.swapsRunning) busy.push(`${a.swapsRunning} swap(s) still running`);
  if (a.tradesSettling) busy.push(`${a.tradesSettling} trade(s) still settling`);
  if (a.p2pRunning) busy.push(`${a.p2pRunning} P2P deal(s) not finished`);
  if (a.loansOpen) busy.push(`${a.loansOpen} loan(s) still open`);
  if (a.withdrawalsRunning) busy.push(`${a.withdrawalsRunning} withdrawal(s) on the way`);
  return busy.length ? `Finish or cancel these first: ${busy.join(", ")}. Nothing was changed.` : null;
}

/** The sign-in email of a closed account: belongs to nobody, so the old email (and the legacy email match) is free again. */
export function closedEmail(userId: string): string {
  return `closed-${userId}@closed.seeds.local`;
}
