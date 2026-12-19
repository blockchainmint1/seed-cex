/**
 * Audit SI1 follow-up: archive a dead TXC / ISK trade payment so the owing member can pay that
 * side again (rules in replace-dead.ts, tested; record checks repeated by the database rule
 * replace_dead_trade_payment). Reads every chain proof from Seeds' own node. Never sends, signs,
 * approves or releases a hold: the replacement itself goes through Ask to finish with the
 * member's own fresh approval and the normal fenced send.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getLeg, type LegId } from "@/lib/chains";
import { deadReplacementProblem, replaceableLeg, type ReplaceLeg } from "./replace-dead";
import { unpayableSide } from "./close-unpayable";

type NodeTx = { confirmations?: number; vin?: Array<{ txid?: string; vout?: number }> };

export async function replaceDeadPayment(adminId: string, tradeId: string, conflictIn: string): Promise<{ ok: boolean; message: string }> {
  const { withIssueAction } = await import("./finish.server");
  return withIssueAction(tradeId, (token) => replaceClaimed(adminId, tradeId, conflictIn.trim().toLowerCase(), token));
}

/**
 * Every fact "is this trade's unconfirmed TXC / ISK payment dead?" rests on, read from the records
 * and Seeds' own node. Shared with closing an unpayable trade (close-unpayable.server.ts) so both
 * team actions use exactly the same proofs.
 */
export async function deadPaymentFacts(adminId: string, tradeId: string, conflictTxid: string) {
  const [{ data: t, error: te }, { data: esc, error: ee }] = await Promise.all([
    supabaseAdmin.from("trades").select("id,status,maker_id,taker_id,pair,side,amount,price").eq("id", tradeId).maybeSingle(),
    supabaseAdmin.from("escrows").select("id,leg,release_txid,sent_raw,sent_network,confirmed_at,expected_amount").eq("trade_id", tradeId),
  ]);
  if (te || ee || !t || !esc) throw new Error("Couldn't read this trade. Nothing was changed.");
  const legs: ReplaceLeg[] = esc.map((e) => ({ id: e.id, leg: e.leg, releaseTxid: e.release_txid, hasRaw: !!e.sent_raw, network: e.sent_network, confirmed: !!e.confirmed_at }));
  const leg = replaceableLeg(legs);
  const facts: Parameters<typeof deadReplacementProblem>[0] = {
    tradeStatus: t.status, adminId, makerId: t.maker_id, takerId: t.taker_id, leg, fence: null, alreadyReplaced: null, otherPayment: null,
    conflictTxid, txIndexSynced: false, oldUnknownToNode: null, conflict: null,
  };
  if (leg?.releaseTxid && (leg.network === "txc" || leg.network === "isk") && /^[a-f0-9]{64}$/.test(conflictTxid)) {
    const chain = leg.network;
    const raw = esc.find((e) => e.id === leg.id)?.sent_raw ?? "";
    const [fence, prior, approvals] = await Promise.all([
      supabaseAdmin.from("utxo_signed_transactions").select("raw,confirmed_at,dead_reason").eq("chain", chain).eq("txid", leg.releaseTxid).maybeSingle(),
      supabaseAdmin.from("trade_payment_replacements").select("id").eq("escrow_id", leg.id).limit(1),
      supabaseAdmin.from("send_approvals").select("status,txid,error").eq("purpose", "trade_leg").eq("ref_id", tradeId).eq("leg", leg.leg),
    ]);
    if (!fence.error && fence.data) facts.fence = { deadReason: fence.data.dead_reason, confirmed: !!fence.data.confirmed_at, sameBytes: fence.data.raw === raw.toLowerCase() };
    if (!prior.error && prior.data) facts.alreadyReplaced = prior.data.length > 0;
    if (!approvals.error && approvals.data) {
      facts.otherPayment = approvals.data.some((a) => a.status === "pending" || a.status === "approved"
        || (a.status === "used" && !a.txid && !a.error) || (!!a.txid && a.txid !== leg.releaseTxid));
    }
    const { RpcError, rpc } = await import("@/lib/rpc.server");
    const { txIndexOn } = await import("@/lib/settle/confirm.server");
    facts.txIndexSynced = await txIndexOn(chain);
    try {
      await rpc<unknown>(chain, "getrawtransaction", [leg.releaseTxid, true]);
      facts.oldUnknownToNode = false;
    } catch (e) {
      facts.oldUnknownToNode = e instanceof RpcError && e.code === -5 ? true : null;
    }
    try {
      const tx = await rpc<NodeTx>(chain, "getrawtransaction", [conflictTxid, true]);
      facts.conflict = {
        confirmations: tx.confirmations ?? 0,
        spends: (tx.vin ?? []).flatMap((i) => typeof i.txid === "string" && typeof i.vout === "number" ? [{ txid: i.txid.toLowerCase(), vout: i.vout }] : []),
      };
    } catch { /* an unreadable transaction proves nothing */ }
  }
  return { trade: t, escrows: esc, leg, facts };
}

async function replaceClaimed(adminId: string, tradeId: string, conflictTxid: string, token: string): Promise<{ ok: boolean; message: string }> {
  const { escrows, leg, facts } = await deadPaymentFacts(adminId, tradeId, conflictTxid);
  // An amount below the network's floor could never be paid again: that trade is closed, not replaced.
  if (unpayableSide(leg, escrows.find((e) => e.id === leg?.id)?.expected_amount)) {
    return { ok: false, message: "The amount owed on this side is smaller than the network accepts, so a fresh payment could never be sent. Use Close unpayable trade instead." };
  }
  const problem = deadReplacementProblem(facts);
  if (problem) return { ok: false, message: problem };
  const { data: done, error } = await supabaseAdmin.rpc("replace_dead_trade_payment", { _trade: tradeId, _token: token, _escrow: leg!.id, _admin: adminId, _conflict_txid: conflictTxid });
  if (error || done !== "replaced") {
    console.error("[replace-dead] refused", tradeId, error?.message ?? done);
    return { ok: false, message: "Seeds couldn't record the replacement, so nothing was changed. Refresh and check the trade." };
  }
  const symbol = getLeg(leg!.leg as LegId).symbol;
  const { alertAdmins } = await import("@/lib/alerts.server");
  await alertAdmins(`⚠️ <b>Dead ${symbol} payment archived on a held trade</b>\nTrade ${tradeId.slice(0, 8)} · old payment ${leg!.releaseTxid!.slice(0, 12)}… · its coin was spent by ${conflictTxid.slice(0, 12)}…\nNothing was sent. The owing member must approve a fresh payment (Ask to finish). Admin ${adminId.slice(0, 8)}.`).catch(() => undefined);
  return { ok: true, message: `The dead ${symbol} payment is archived. Now use Ask to finish: the owing member gets one fresh approval for the same amount. Nothing was sent.` };
}

/** Sides of these trades whose dead payment was archived (escrow id → old payment id). Throws when unreadable. */
export async function replacedSides(tradeIds: string[]): Promise<Map<string, string>> {
  if (!tradeIds.length) return new Map();
  const { data, error } = await supabaseAdmin.from("trade_payment_replacements").select("escrow_id,old_txid").in("trade_id", tradeIds);
  if (error || !data) throw new Error("Couldn't read the payment replacement records.");
  return new Map(data.map((r) => [r.escrow_id, r.old_txid]));
}
