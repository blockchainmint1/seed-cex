/** Recovery may submit only the original bytes to an order still able to receive them. */
export function tsdReplayAllowed(
  p: {
    raw: string | null;
    txid: string | null;
    orderStatus: string;
    expiresAt: string | null;
    lastReplay: string | null;
  },
  now: number,
) {
  return (
    Boolean(p.raw && p.txid) &&
    p.orderStatus === "awaiting_deposit" &&
    (p.expiresAt === null || Date.parse(p.expiresAt) - now >= 600_000) &&
    (p.lastReplay === null || now - Date.parse(p.lastReplay) >= 600_000)
  );
}

/** An absent lookup never proves that a signed payment cannot still spend. */
export async function replayTsdBytes(raw: string, submit: (bytes: string) => Promise<unknown>) {
  await submit(raw);
}

export type FailedChildArtifacts = {
  status: string;
  txid: string | null;
  approve_txid: string | null;
  reset_txid: string | null;
  out_txid: string | null;
  signing_until: string | null;
};

/**
 * OP1: only a failed child that cannot have broadcast anything may close its parent.
 * Unknown evidence counts and malformed lease timestamps deliberately fail closed.
 */
export function canCloseArtifactFreeFailedChild(
  s: FailedChildArtifacts,
  evidenceCount: number,
  now = Date.now(),
): boolean {
  if (s.status !== "failed" || evidenceCount !== 0) return false;
  if (s.txid || s.approve_txid || s.reset_txid || s.out_txid) return false;
  if (s.signing_until === null) return true;
  const signingUntil = Date.parse(s.signing_until);
  return Number.isFinite(signingUntil) && signingUntil <= now;
}

/** Every child must independently prove that no payment can still exist. */
export function allChildrenArtifactFreeFailed(
  children: Array<FailedChildArtifacts & { id: string }>,
  evidenceCounts: ReadonlyMap<string, number>,
  now = Date.now(),
): boolean {
  return children.length > 0 && children.every((child) =>
    canCloseArtifactFreeFailedChild(child, evidenceCounts.get(child.id) ?? -1, now));
}
