/** An interrupted send can only be recovered from the same immutable payment terms. */
export function matchingSendEvidence(a: {
  status: string; txid: string | null; userId: string; amount: number; from: string; to: string;
}, want: { payer: string | null; amount: number }) {
  return a.status === "used" && !!a.txid && /^[0-9a-f]{64}$/i.test(a.txid.replace(/^0x/, ""))
    && a.userId === want.payer && Number.isFinite(a.amount)
    && Math.abs(a.amount - want.amount) <= 1e-8 && !!a.from && !!a.to;
}

/** Both records must succeed before a network can receive the signed transaction. */
export async function persistBeforeBroadcast<T>(evidence: T, escrow: (e: T) => Promise<void>, approval: () => Promise<void>) {
  await escrow(evidence);
  await approval();
}