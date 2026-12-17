import { btcSignedEvidence } from "./payment.server";
import { broadcastBtcTx } from "./io.server";

/** Discriminator required by the existing immutable withdrawal evidence trigger. */
export function btcWithdrawalEvidence(raw: string) { return { chain: "BTC" as const, btc_raw: raw }; }

/** Unknown lookup only, never a known mempool payment; use send time, not the sweep's updated_at. */
export function shouldReplayBtcWithdrawal(status: { confirmations: number | null } | null, sentAt: string | null, now = Date.now()): boolean {
  if (status?.confirmations != null || !sentAt) return false;
  const age = now - Date.parse(sentAt);
  return Number.isFinite(age) && age > 20 * 60_000;
}

/** Replay a saved withdrawal, never open a key or construct a new transaction. */
export async function replayBtcWithdrawal(txid: string, meta: unknown, broadcast = broadcastBtcTx): Promise<boolean> {
  if (!meta || typeof meta !== "object" || !("chain" in meta) || meta.chain !== "BTC" || !("btc_raw" in meta) || typeof meta.btc_raw !== "string") return false;
  if (btcSignedEvidence(meta.btc_raw).txid !== txid.toLowerCase()) throw new Error("Saved Bitcoin withdrawal bytes do not match its transaction id.");
  await broadcast(meta.btc_raw);
  return true;
}
