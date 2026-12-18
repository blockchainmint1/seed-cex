/**
 * Audit SI1 follow-up: may the team archive a dead trade payment so the owing member can pay
 * that side again? Pure, tested. Every chain fact comes from Seeds' own node; a fact that
 * could not be read is null and always refuses. The database rule replace_dead_trade_payment
 * repeats the record checks; nothing here sends or approves anything.
 */
export const DEAD_REPLACE_CONFIRMATIONS = 6;

export type ReplaceLeg = { id: string; leg: string; releaseTxid: string | null; hasRaw: boolean; network: string | null; confirmed: boolean };

/** The coin the signed-coin fence recorded as spent elsewhere ("conflict:<txid>:<vout>"). */
export function spentCoinOf(deadReason: string | null | undefined): { txid: string; vout: number } | null {
  const m = /^conflict:([a-f0-9]{64}):(\d{1,9})$/.exec(deadReason ?? "");
  return m ? { txid: m[1]!, vout: Number(m[2]) } : null;
}

/** The one side whose payment could be replaced: sent, unconfirmed, TXC/ISK, with the other side confirmed. */
export function replaceableLeg(legs: ReplaceLeg[]): ReplaceLeg | null {
  if (legs.length !== 2) return null;
  const open = legs.filter((l) => l.releaseTxid && !l.confirmed);
  const paid = legs.filter((l) => l.releaseTxid && l.confirmed);
  const one = open[0];
  if (open.length !== 1 || paid.length !== 1 || !one || !one.hasRaw || (one.network !== "txc" && one.network !== "isk")) return null;
  return one;
}

export function deadReplacementProblem(p: {
  tradeStatus: string;
  adminId: string;
  makerId: string | null;
  takerId: string | null;
  leg: ReplaceLeg | null;
  /** The payment's row in the signed-coin record; null = none or unreadable. */
  fence: { deadReason: string | null; confirmed: boolean; sameBytes: boolean } | null;
  alreadyReplaced: boolean | null;
  /** Another live approval or another payment reference exists for this side; null = unreadable. */
  otherPayment: boolean | null;
  conflictTxid: string;
  txIndexSynced: boolean;
  /** true only when the node answered "no such transaction" for the old payment. */
  oldUnknownToNode: boolean | null;
  /** The named conflicting transaction as the node reports it; null = unknown or unreadable. */
  conflict: { confirmations: number; spends: Array<{ txid: string; vout: number }> } | null;
}): string | null {
  if (p.tradeStatus !== "disputed") return "Only a held trade can have a payment replaced.";
  if (p.adminId === p.makerId || p.adminId === p.takerId) return "This is your own trade. Another admin has to do this.";
  if (!p.leg || !p.leg.releaseTxid) return "This trade has no unconfirmed TXC or ISK payment to replace, or the other side isn't confirmed yet.";
  if (!/^[a-f0-9]{64}$/.test(p.conflictTxid)) return "Enter the 64-character id of the transaction that spent the old payment's coin.";
  if (p.conflictTxid === p.leg.releaseTxid) return "That is the dead payment itself. Enter the transaction that spent its coin instead.";
  if (p.alreadyReplaced !== false) return p.alreadyReplaced ? "This side's payment was already replaced once. It can't be replaced again." : "Seeds couldn't read this side's replacement history. Nothing was changed.";
  if (p.otherPayment !== false) return p.otherPayment ? "Another approval or payment exists for this side. Check it before replacing anything." : "Seeds couldn't read this side's approvals. Nothing was changed.";
  if (!p.fence || !p.fence.sameBytes) return "This payment isn't in Seeds' signed-coin record yet. Older payments are loaded after the next publish.";
  if (p.fence.confirmed) return "This payment is confirmed. There is nothing to replace.";
  const spent = spentCoinOf(p.fence.deadReason);
  if (!spent) return "Seeds hasn't proved this payment dead by a confirmed conflicting spend, so it may still arrive. Nothing was changed.";
  if (!p.txIndexSynced) return "The node's transaction index is not synced, so it can't prove the old payment is gone. Nothing was changed.";
  if (p.oldUnknownToNode !== true) return "The node knows the old payment or could not answer. It may still confirm, so nothing was changed.";
  if (!p.conflict) return "The node doesn't know the transaction you entered, or could not answer. Nothing was changed.";
  if (!p.conflict.spends.some((c) => c.txid === spent.txid && c.vout === spent.vout)) return "The transaction you entered does not spend the old payment's coin. Nothing was changed.";
  if (!(p.conflict.confirmations >= DEAD_REPLACE_CONFIRMATIONS)) return `The conflicting transaction needs ${DEAD_REPLACE_CONFIRMATIONS} confirmations first. Nothing was changed.`;
  return null;
}
