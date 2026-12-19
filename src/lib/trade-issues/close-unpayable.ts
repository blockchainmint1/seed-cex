/**
 * Audit DN1 follow-up (design accepted in auditor report 16): may the team close a held trade
 * whose owed native TXC / ISK amount is below the network's dust floor? Pure, tested. Every
 * "is the old payment dead" fact is the one replacing a dead payment uses (replace-dead.ts);
 * this adds the floor test. The database rule close_unpayable_trade repeats the record checks
 * and the floor test; nothing here sends, approves or moves coins.
 */
import { NODE_DUST_FLOOR_UNITS } from "@/lib/utxo/dust";
import { deadReplacementProblem, type ReplaceLeg } from "./replace-dead";

/** Closed by a team ruling without both sides paid. Never "settled"; no settlement or issue path picks it up. */
export const CLOSED_UNPAYABLE_STATUS = "arbitrated";
export const OWNER_APPROVAL_MIN = 10;
export const OWNER_APPROVAL_MAX = 500;

/** The network floor for a native side, in units; null for every side that is not native TXC or ISK. */
export function unpayableFloorUnits(leg: string | null | undefined): number | null {
  return leg === "txc" ? NODE_DUST_FLOOR_UNITS.txc : leg === "isk" ? NODE_DUST_FLOOR_UNITS.isk : null;
}

/** Whole coins → units; null unless a positive whole number of units. */
export function coinUnits(amount: number | string | null | undefined): number | null {
  if (amount == null || amount === "") return null;
  const units = Math.round(Number(amount) * 1e8);
  return Number.isSafeInteger(units) && units > 0 ? units : null;
}

/** A native TXC / ISK side, sent on its own network, owing less than that network can carry. */
export function unpayableSide(leg: Pick<ReplaceLeg, "leg" | "network"> | null, owedAmount: number | string | null | undefined): boolean {
  const floor = unpayableFloorUnits(leg?.leg);
  const units = coinUnits(owedAmount);
  return !!leg && floor != null && leg.network === leg.leg && units != null && units < floor;
}

export function closeUnpayableProblem(p: Parameters<typeof deadReplacementProblem>[0] & {
  /** The owed side's amount from the trade's own immutable terms; null = could not be derived. */
  owedAmount: number | null;
  /** The amount recorded on the owed side; must agree with the terms. */
  recordedAmount: number | string | null;
  ownerApproval: string;
}): string | null {
  if (p.tradeStatus !== "disputed") return "Only a held trade can be closed as unpayable.";
  if (p.adminId === p.makerId || p.adminId === p.takerId) return "This is your own trade. Another admin has to do this.";
  if (!p.leg || !p.leg.releaseTxid) return "This trade has no unconfirmed TXC or ISK payment, or the other side isn't confirmed yet.";
  const floor = unpayableFloorUnits(p.leg.leg);
  if (floor == null || p.leg.network !== p.leg.leg) return "Only a side that owes native TXC or ISK can be closed as unpayable.";
  const owed = coinUnits(p.owedAmount), recorded = coinUnits(p.recordedAmount);
  if (owed == null || recorded == null || owed !== recorded) return "Seeds couldn't confirm the amount owed from the trade's own terms. Nothing was changed.";
  if (owed >= floor) return "The amount owed can still be paid, so this trade can't be closed as unpayable. Use Replace dead payment, then Ask to finish.";
  const approval = p.ownerApproval.trim();
  if (approval.length < OWNER_APPROVAL_MIN || approval.length > OWNER_APPROVAL_MAX) return "Record the owner's approval: who approved closing this trade, and when.";
  return deadReplacementProblem(p);
}

const coins = (n: number) => n.toFixed(8).replace(/\.?0+$/, "");

/** The plain notice each member gets. `sent` is the member who already paid and receives nothing back. */
export function closureNotice(p: { to: "sent" | "owed"; tradeRef: string; paidAmount: number; paidSymbol: string; owedAmount: number; owedSymbol: string; floorUnits: number }): { subject: string; message: string } {
  const min = `${coins(p.floorUnits / 1e8)} ${p.owedSymbol}`, paid = `${coins(p.paidAmount)} ${p.paidSymbol}`, owed = `${coins(p.owedAmount)} ${p.owedSymbol}`;
  const why = `${owed} is smaller than the smallest payment the ${p.owedSymbol} network accepts (${min}), so it can never be sent by anyone.`;
  const subject = `Trade ${p.tradeRef} was closed by the Seeds team`;
  if (p.to === "sent") {
    return { subject, message: [
      `You sent ${paid} in this trade and were due ${owed} in return.`,
      why,
      `The ${paid} you sent has already arrived in the other member's wallet and stays with them. Seeds can't reverse a confirmed payment, and you will not receive the ${owed}.`,
      "Seeds has closed the trade. Nothing else will be sent or asked of you for it. Seeds' minimum order size now stops trades this small from matching.",
    ].join("\n\n") };
  }
  return { subject, message: [
    `You received ${paid} in this trade and owed ${owed} in return.`,
    why,
    `Seeds has closed the trade and will not ask you for the ${owed}. The ${paid} you received stays with you, and the coins Seeds had set aside in your pocket for this trade are free again.`,
    "Nothing else will be sent or asked of you for it. Seeds' minimum order size now stops trades this small from matching.",
  ].join("\n\n") };
}
