/**
 * Audit DN1 follow-up (design accepted in auditor report 16): close a held trade whose owed
 * native TXC / ISK amount is below the network's dust floor (rules in close-unpayable.ts, tested;
 * record checks and the floor test repeated by the database rule close_unpayable_trade, 0278).
 * Reads the same chain proofs as replacing a dead payment. Never sends, signs or approves: the
 * paid side stays as it is, the owed side's holds are released by the database rule, and both
 * members are told in plain words.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getLeg, type LegId } from "@/lib/chains";
import { delivererOf, legAmount, legRole, type TradeShape } from "@/lib/leg-roles";
import { closeUnpayableProblem, closureNotice, unpayableFloorUnits } from "./close-unpayable";

export async function closeUnpayableTrade(adminId: string, tradeId: string, conflictIn: string, ownerApproval: string): Promise<{ ok: boolean; message: string }> {
  const { withIssueAction } = await import("./finish.server");
  return withIssueAction(tradeId, (token) => closeClaimed(adminId, tradeId, conflictIn.trim().toLowerCase(), ownerApproval.trim(), token));
}

async function closeClaimed(adminId: string, tradeId: string, conflictTxid: string, ownerApproval: string, token: string): Promise<{ ok: boolean; message: string }> {
  const { deadPaymentFacts } = await import("./replace-dead.server");
  const { trade, escrows, leg, facts } = await deadPaymentFacts(adminId, tradeId, conflictTxid);
  const owedRow = escrows.find((e) => e.id === leg?.id), paidRow = escrows.find((e) => e.id !== leg?.id);
  const shape = { ...trade, amount: Number(trade.amount), price: Number(trade.price) } as unknown as TradeShape;
  // The owed amount comes from the trade's own immutable terms (audit C1), never from the stored row alone.
  let owedAmount: number | null = null;
  try { if (leg) owedAmount = legAmount(shape, legRole(trade.pair, leg.leg as LegId)); } catch { owedAmount = null; }
  const problem = closeUnpayableProblem({ ...facts, owedAmount, recordedAmount: owedRow?.expected_amount ?? null, ownerApproval });
  if (problem) return { ok: false, message: problem };
  const { data: done, error } = await supabaseAdmin.rpc("close_unpayable_trade", { _trade: tradeId, _token: token, _escrow: leg!.id, _admin: adminId, _conflict_txid: conflictTxid, _owner_approval: ownerApproval });
  if (error || done !== "closed") {
    console.error("[close-unpayable] refused", tradeId, error?.message ?? done);
    return { ok: false, message: "Seeds couldn't record the closure, so nothing was changed. Refresh and check the trade." };
  }
  // The trade is closed from here on; a notice that can't be delivered never undoes it.
  const owedLeg = leg!.leg as LegId, owedSymbol = getLeg(owedLeg).symbol;
  const paidLeg = paidRow?.leg as LegId | undefined;
  const told: string[] = [], missed: string[] = [];
  if (paidLeg && owedAmount != null) {
    const base = { tradeRef: tradeId.slice(0, 8), paidAmount: legAmount(shape, legRole(trade.pair, paidLeg)), paidSymbol: getLeg(paidLeg).symbol, owedAmount, owedSymbol, floorUnits: unpayableFloorUnits(owedLeg)! };
    const { memberContact, sendMemberMessage } = await import("@/lib/admin-member-message.server");
    for (const to of ["sent", "owed"] as const) {
      const who = to === "sent" ? "the member who already paid" : "the member who owed the small amount";
      const member = delivererOf(shape, legRole(trade.pair, to === "sent" ? paidLeg : owedLeg));
      try {
        if (!member) throw new Error("no member");
        const contact = await memberContact(member);
        const channel = contact.telegram ? "telegram" as const : contact.email ? "email" as const : null;
        if (!channel) throw new Error("no contact");
        await sendMemberMessage(adminId, { userId: member, requestId: crypto.randomUUID(), channel, ...closureNotice({ ...base, to }) });
        told.push(who);
      } catch { missed.push(who); }
    }
  } else missed.push("both members");
  const { alertAdmins } = await import("@/lib/alerts.server");
  await alertAdmins(`⚠️ <b>Unpayable trade closed by the team</b>\nTrade ${tradeId.slice(0, 8)} · ${owedAmount ?? "?"} ${owedSymbol} owed is below the network minimum and can never be sent.\nNothing was sent. The paid side stays as it is. Admin ${adminId.slice(0, 8)}.${missed.length ? `\nNotice not delivered to: ${missed.join(", ")}.` : ""}`).catch(() => undefined);
  const notice = missed.length
    ? ` Seeds could not deliver the notice to ${missed.join(" and ")}; please contact them yourself.`
    : ` Both members were told${told.length ? "" : ""}.`;
  return { ok: true, message: `The trade is closed. Nothing was sent, the paid side stays as it is, and the coins set aside for the unpayable ${owedSymbol} are free again.${notice}` };
}
