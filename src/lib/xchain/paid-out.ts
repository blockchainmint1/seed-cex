/** Pure: the amount of `asset` a THORChain/Maya /tx/status lists as paid out (OUT memo, 1e8 units). */
export type OutTx = { memo?: string; chain?: string; coins?: Array<{ asset?: string; amount?: string }> };
export function paidOut(outTxs: OutTx[] | undefined, asset: string): number | null {
  const want = asset.toUpperCase();
  const out = outTxs?.find((o) => /^OUT/i.test(o.memo ?? "") && (o.coins ?? []).some((x) => (x.asset ?? "").toUpperCase() === want));
  const c = out?.coins?.find((x) => (x.asset ?? "").toUpperCase() === want);
  const n = c?.amount ? Number(c.amount) / 1e8 : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}
