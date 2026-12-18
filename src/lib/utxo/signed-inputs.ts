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

/**
 * Audit SI2: the node's "no such transaction" (error -5) proves the payment is unknown only
 * when the node keeps a synced transaction index. Without it a confirmed payment answers the
 * same way, so the answer counts as a failed read and the payment keeps waiting.
 */
export function nodeLookupMiss(errorCode: number | undefined, txIndexSynced: boolean): "unknown" | null {
  return errorCode === -5 && txIndexSynced ? "unknown" : null;
}

/** Drop every candidate coin another signed payment still holds. */
export function withoutHeldCoins<T extends { txid: string; vout: number }>(rows: T[], held: Array<{ prev_txid: string; vout: number }>): T[] {
  if (!held.length) return rows;
  const blocked = new Set(held.map((h) => `${h.prev_txid.toLowerCase()}:${h.vout}`));
  return rows.filter((r) => !blocked.has(`${r.txid.toLowerCase()}:${r.vout}`));
}

export const SIGNED_COIN_HELD = "A coin in this payment is already reserved by another Seeds payment. Nothing was sent.";

/**
 * Audit SI3: refusals from Seeds' own node that can never turn into an acceptance of the same
 * bytes. Anything about missing or spent coins, mempool conflicts, mempool fee levels,
 * replacement or "already known" is deliberately absent: those can change or mean it was sent.
 * The database rule holds the same list.
 */
export const PERMANENT_REJECT_REASONS = [
  "min relay fee not met", "dust", "tx-size", "tx-size-small", "scriptsig-size", "scriptsig-not-pushonly", "scriptpubkey",
  "bare-multisig", "multi-op-return", "version", "bad-txns-too-many-sigops", "bad-txns-vin-empty", "bad-txns-vout-empty",
  "bad-txns-oversize", "bad-txns-vout-negative", "bad-txns-vout-toolarge", "bad-txns-txouttotal-toolarge",
  "bad-txns-inputs-duplicate", "bad-txns-in-belowout", "bad-txns-inputvalues-outofrange", "bad-txns-nonstandard-inputs",
  "mandatory-script-verify-flag-failed", "non-mandatory-script-verify-flag",
] as const;

/** The stored form of a permanent refusal, or null when the node's reason is not on the list. */
export function permanentRejectReason(reason: unknown): string | null {
  if (typeof reason !== "string") return null;
  // "64: dust" (older nodes) and "mandatory-script-verify-flag-failed (Signature must be zero…)" carry extras around the reason.
  const core = reason.trim().toLowerCase().replace(/^\d+:\s*/, "").replace(/\s*\(.*$/, "");
  return (PERMANENT_REJECT_REASONS as readonly string[]).includes(core) ? core : null;
}

export const SIGNED_RELEASE_MAX_COINS = 100;

/**
 * Audit SI6: every address a held coin came from must be a member's pocket or an address Seeds
 * itself operates. One address that is neither means the trace failed.
 */
export function heldCoinAddressesKnown(addresses: string[], pocketAddresses: string[], seedsAddresses: string[]): boolean {
  const known = new Set([...pocketAddresses, ...seedsAddresses]);
  return addresses.length > 0 && addresses.every((a) => known.has(a));
}

/**
 * Audit SI3: may an admin release the coins a signed payment holds? Every fact comes from
 * Seeds' own node; a fact that could not be read is null and always refuses.
 */
export function signedReleaseProblem(p: {
  chain: string;
  settled: boolean;
  txIndexSynced: boolean;
  /** true only when the node answered "no such transaction". */
  unknownToNode: boolean | null;
  /** One entry per held coin: still unspent in the block-only coin set? */
  coinsUnspent: Array<boolean | null>;
  /** The node's testmempoolaccept answer for the stored bytes. */
  accept: { allowed: boolean; reason: unknown } | null;
  /** Members whose pockets the held coins came from; null = could not all be traced. */
  owners: string[] | null;
  adminId: string;
}): string | null {
  if (p.chain !== "txc" && p.chain !== "isk") return "A supervised release needs a Seeds node for this coin. Litecoin payments settle on confirmations only.";
  if (p.settled) return "This payment already has a final outcome.";
  if (!p.txIndexSynced) return "The node's transaction index is not synced, so it can't prove this payment is unknown. Nothing was released.";
  if (p.unknownToNode !== true) return "The node knows this payment or could not answer. It may still confirm, so nothing was released.";
  if (!p.coinsUnspent.length || p.coinsUnspent.length > SIGNED_RELEASE_MAX_COINS) return "This payment's held coins could not all be checked. Nothing was released.";
  if (p.coinsUnspent.some((c) => c === null)) return "A held coin could not be read from the node. Nothing was released.";
  if (p.coinsUnspent.some((c) => c === false)) return "One of this payment's coins is already spent in a block. The automatic check closes it; nothing to release by hand.";
  if (!p.accept) return "The node could not test this payment. Nothing was released.";
  if (p.accept.allowed) return "The node would accept this payment, so it is not refused. Nothing was released.";
  if (!permanentRejectReason(p.accept.reason)) return "The node's refusal is not a permanent one, so this payment may still go through. Nothing was released.";
  if (!p.owners) return "Seeds could not trace whose pocket every held coin came from. Nothing was released.";
  if (p.owners.includes(p.adminId)) return "These coins came from your own pocket. Another admin has to release them.";
  return null;
}

/**
 * Audit SI4: what the one-time load of payments signed before the fence does with one saved
 * payment. `confirmations` is null when the node or explorer could not answer or does not know
 * it; such a payment is loaded, because holding its coins is the safe side and the sweep
 * settles it later.
 */
export function backfillDecision(p: { alreadyRecorded: boolean; confirmations: number | null }): "already_recorded" | "confirmed" | "load" {
  if (p.alreadyRecorded) return "already_recorded";
  return p.confirmations !== null && p.confirmations >= SIGNED_TX_BURIED_CONFIRMATIONS ? "confirmed" : "load";
}
