/**
 * Smallest output the TXC / ISK / LTC networks relay ("dust floor"). Pure: no I/O.
 *
 * Audit DN2 (Dec 19, 2026): Seeds used Bitcoin's 546 units, but these are Litecoin-family
 * chains with a floor ten times higher. Measured on Seeds' own TXC and ISK nodes with
 * testmempoolaccept (5,459 units → "dust", 5,460 → not dust); LTC is Litecoin Core's
 * published default (30,000 per 1,000 bytes × 182 bytes), not measured, as Seeds runs no LTC node.
 * A payment or change output below the floor is refused by every node and can never confirm.
 */
import type { FeeCapChain } from "./fee-cap";

export const NODE_DUST_FLOOR_UNITS: Record<FeeCapChain, number> = { txc: 5_460, isk: 5_460, ltc: 5_460 };

/** Change the network would refuse goes to the network fee instead (the fee cap is checked afterwards). */
export function splitChange(change: bigint, floorUnits: number): { change: bigint; toFee: bigint } {
  if (change < 0n) throw new Error("Change can't be negative");
  return change >= BigInt(floorUnits) ? { change, toFee: 0n } : { change: 0n, toFee: change };
}

/**
 * Why the node would refuse these bytes, or null when it would take them. "Already known" answers
 * mean the same bytes were sent before, which is not a refusal. A missing answer refuses.
 */
export function nodeRefusal(answer: { allowed?: boolean; "reject-reason"?: string } | null | undefined): string | null {
  if (!answer) return "no answer from the network";
  if (answer.allowed === true) return null;
  const reason = String(answer["reject-reason"] ?? "").trim();
  if (/^(\d+:\s*)?txn-already-(in-mempool|known)$/i.test(reason)) return null;
  return reason || "no reason given";
}
