/** An unsigned claim can be fenced out after the same lease used by claimLeg. */
export const UNSIGNED_CLAIM_LEASE_MS = 10 * 60_000;
export type UnsignedLeg = {
  id: string; claimed_at: string | null; release_txid: string | null; funding_txid: string | null;
  sent_raw: string | null; sent_at: string | null; confirmed_at: string | null; funded_amount: number | string;
};
export function unsignedRestartSafe(legs: UnsignedLeg[], approvalTxids: number, nowMs: number): boolean {
  if (legs.length !== 2 || approvalTxids !== 0) return false;
  return legs.every(l => {
    if (l.release_txid != null || l.funding_txid != null || l.sent_raw != null || l.sent_at != null || l.confirmed_at != null || Number(l.funded_amount) !== 0) return false;
    return l.claimed_at == null || (Number.isFinite(Date.parse(l.claimed_at)) && nowMs - Date.parse(l.claimed_at) >= UNSIGNED_CLAIM_LEASE_MS);
  });
}
/** Clearing the exact old claim fences saveSignedEscrow; if a signature wins, stop. */
export async function fenceUnsignedRestart(steps: {
  read: () => Promise<{ legs: UnsignedLeg[]; approvalTxids: number }>;
  release: (leg: UnsignedLeg) => Promise<boolean>;
  now: () => number;
}): Promise<boolean> {
  const proof = await steps.read();
  if (!unsignedRestartSafe(proof.legs, proof.approvalTxids, steps.now())) return false;
  for (const l of proof.legs) if (l.claimed_at != null && !(await steps.release(l))) return false;
  const after = await steps.read();
  return unsignedRestartSafe(after.legs, after.approvalTxids, steps.now()) && after.legs.every(l => l.claimed_at == null);
}
/** Derive both original-order approvals before restarting; never resurrect ended rows. */
export async function recoverUnsignedTrade<A>(steps: {
  fence: () => Promise<boolean>; derive: (side: number) => Promise<A | null>;
  prepare?: () => Promise<void>;
  cancel: (approval: A) => Promise<void>; transition: () => Promise<boolean>;
  record: () => Promise<void>; send: () => Promise<void>;
}): Promise<"unsafe" | "approval_unavailable" | "changed" | "restarted"> {
  if (!(await steps.fence())) return "unsafe";
  await steps.prepare?.();
  const approvals: A[] = [];
  let moved = false;
  try {
    for (const side of [0, 1]) {
      const a = await steps.derive(side);
      if (a == null) return "approval_unavailable";
      approvals.push(a);
    }
    moved = await steps.transition();
    if (!moved) return "changed";
  } finally {
    if (!moved) await Promise.all(approvals.map(a => steps.cancel(a)));
  }
  await steps.record();
  await steps.send();
  return "restarted";
}
