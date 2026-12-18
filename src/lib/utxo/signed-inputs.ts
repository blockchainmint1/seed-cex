/**
 * Audit SI1: rules for coins held by a signed TXC / ISK / LTC payment that is not yet settled.
 * A claim ends only on a final outcome: the payment is buried in the chain, or one of its own
 * coins was spent by another transaction that is in a block. Never on a timer.
 */
export const SIGNED_TX_BURIED_CONFIRMATIONS = 6;
/** A payment the node has never heard of is left alone this long before a conflict is even looked for. */
export const SIGNED_TX_DEAD_MIN_AGE_MS = 30 * 60_000;
export const SIGNED_TX_SWEEP_BATCH = 25;
export const SIGNED_TX_MAX_INPUTS_CHECKED = 20;

export type SignedInputFact = {
  txid: string;
  vout: number;
  /** Does the node's block-only coin set still hold it? null = could not be read. */
  unspentInChain: boolean | null;
  /** Confirmations of the transaction that created it; null = unknown or unreadable. */
  createdConfirmations: number | null;
  /** Did that transaction really have this output? */
  outputExists: boolean | null;
};

export type SignedTxOutcome =
  | { kind: "confirmed" }
  | { kind: "dead"; spent: { txid: string; vout: number } }
  | { kind: "waiting" };

/**
 * `confirmations`: a number when the node knows the payment (0 = waiting for a block),
 * "unknown" only when the node definitely answered that it has no such transaction,
 * null when the read failed. `inputs` is consulted only for an unknown, old-enough payment.
 */
export function signedTxOutcome(p: {
  ageMs: number;
  confirmations: number | "unknown" | null;
  inputs: SignedInputFact[] | null;
}): SignedTxOutcome {
  if (typeof p.confirmations === "number") {
    return p.confirmations >= SIGNED_TX_BURIED_CONFIRMATIONS ? { kind: "confirmed" } : { kind: "waiting" };
  }
  if (p.confirmations !== "unknown" || !(p.ageMs >= SIGNED_TX_DEAD_MIN_AGE_MS) || !p.inputs) return { kind: "waiting" };
  const spent = p.inputs.find((i) => i.unspentInChain === false && i.outputExists === true && (i.createdConfirmations ?? 0) >= 1);
  return spent ? { kind: "dead", spent: { txid: spent.txid, vout: spent.vout } } : { kind: "waiting" };
}

/** Drop every candidate coin another signed payment still holds. */
export function withoutHeldCoins<T extends { txid: string; vout: number }>(rows: T[], held: Array<{ prev_txid: string; vout: number }>): T[] {
  if (!held.length) return rows;
  const blocked = new Set(held.map((h) => `${h.prev_txid.toLowerCase()}:${h.vout}`));
  return rows.filter((r) => !blocked.has(`${r.txid.toLowerCase()}:${r.vout}`));
}

export const SIGNED_COIN_HELD = "A coin in this payment is already reserved by another Seeds payment. Nothing was sent.";
