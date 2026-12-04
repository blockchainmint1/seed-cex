/**
 * Team tools for held exchange trades (Admin → Team issues). Rules in diagnose.ts (tested).
 * - askToFinish: sends the owing member ONE fresh approval for exactly the side they still owe.
 *   Nothing moves until that member approves; then resumeFinishRequest hands the trade back to
 *   the settlement watcher, which sends through the usual guards (claim, evidence, approval match).
 * - callOff: only when no side was ever sent; nothing is owed.
 * Never resets, reuses or clears an old approval, and never sends for a member.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getLeg, type LegId } from "@/lib/chains";
import { delivererOf, legAmount, legRole, receiverOf, type TradeShape } from "@/lib/leg-roles";
import { causeFromError, diagnoseTrade, type CaseEvent, type CaseFile, type CaseLeg } from "./diagnose";

export const FINISH_TTL_MS = 24 * 60 * 60_000;

const TRADE_COLS = "id, pair, side, amount, price, status, maker_id, taker_id, maker_order_id, taker_order_id, settle_started_at";

async function names(ids: string[]) {
  const { data } = await supabaseAdmin.from("profiles").select("id, display_name").in("id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
  return (id: string | null) => data?.find((p) => p.id === id)?.display_name || (id ? id.slice(0, 8) : "Unknown member");
}

/** Build the case file for one trade from the database (server truth, never the browser's copy). */
export async function caseFor(tradeId: string): Promise<{ trade: TradeShape & { id: string; status: string; settle_started_at: string | null }; file: CaseFile; legs: CaseLeg[] } | null> {
  const { data: t } = await supabaseAdmin.from("trades").select(TRADE_COLS).eq("id", tradeId).maybeSingle();
  if (!t) return null;
  const shape = { ...t, amount: Number(t.amount), price: Number(t.price) } as unknown as TradeShape & { id: string; status: string; settle_started_at: string | null };
  const [esc, ap, ev] = await Promise.all([
    supabaseAdmin.from("escrows").select("leg, release_txid, confirmed_at").eq("trade_id", tradeId),
    supabaseAdmin.from("send_approvals").select("leg, error, created_at").eq("purpose", "trade_leg").eq("ref_id", tradeId).order("created_at", { ascending: false }),
    supabaseAdmin.from("trade_events").select("event, detail").eq("trade_id", tradeId).order("created_at", { ascending: false }).limit(200),
  ]);
  const name = await names([t.maker_id, t.taker_id].filter((x): x is string => !!x));
  const legs: CaseLeg[] = (esc.data ?? []).map((e) => {
    const leg = e.leg as LegId;
    const role = legRole(t.pair, leg);
    return {
      leg, symbol: getLeg(leg).symbol, amount: legAmount(shape, role),
      payer: name(delivererOf(shape, role)), receiver: name(receiverOf(shape, role)),
      sent: !!e.release_txid, confirmed: !!e.confirmed_at,
      error: ap.data?.find((a) => a.leg === leg && a.error)?.error ?? null,
    };
  });
  // Taker pays first: show the paid side first.
  legs.sort((a, b) => Number(b.sent) - Number(a.sent));
  return { trade: shape, legs, file: diagnoseTrade(legs, (ev.data ?? []) as CaseEvent[]) };
}

/** Remember the detected cause once, so the lessons report counts every held trade. */
export async function recordAutoCause(tradeId: string, cause: string) {
  await supabaseAdmin.from("trade_issue_causes").upsert({ trade_id: tradeId, auto_cause: cause, updated_at: new Date().toISOString() }, { onConflict: "trade_id", ignoreDuplicates: false });
}

export async function askToFinish(adminId: string, tradeId: string): Promise<{ ok: boolean; message: string }> {
  const c = await caseFor(tradeId);
  if (!c) throw new Error("Trade not found.");
  if (c.trade.status !== "disputed") return { ok: false, message: "Only held trades can be finished this way." };
  if (c.file.action.kind !== "ask_to_finish") return { ok: false, message: "This trade isn't ready for Ask to finish: " + c.file.nextStep };
  const leg = c.file.action.leg as LegId;
  const payer = delivererOf(c.trade, legRole(c.trade.pair, leg));
  if (!payer) return { ok: false, message: "This trade has no paying member for that side." };
  const { tradingFrozenReason } = await import("@/lib/settle/confirm.server");
  if (await tradingFrozenReason(payer)) return { ok: false, message: "That member's trading is frozen for a team review. Lift the freeze first." };
  const { previewPocketLeg, tapTermsOf } = await import("@/lib/pocket-send/trade.server");
  const p = await previewPocketLeg(payer, tradeId, leg);
  if (!p.ready || !p.fromAddress || !p.toAddress) return { ok: false, message: `Not sent: ${p.reason ?? "the member's pocket can't pay this side yet."}` };
  const { pocketSender } = await import("@/lib/pocket-send/pocket.server");
  const s = await pocketSender(payer, leg, "trade");
  if (!s.ok) return { ok: false, message: `Not sent: ${s.reason}` };
  // Bobby, Dec 4: when the member's own order tap is still live and covers this side, it already
  // authorizes the payment — finish with it, no second tap. Same derivation and checks as autosettle.
  const viaOrder = await finishFromOrderApproval(adminId, tradeId, c.trade as never, leg, payer, p.amount, p.toAddress);
  if (viaOrder) return viaOrder;
  const { requestSendApproval } = await import("@/lib/pocket-send/approvals.server");
  try {
    await requestSendApproval({
      userId: payer, linkId: s.link.id, purpose: "trade_leg", refId: tradeId, leg, amount: p.amount,
      from: p.fromAddress, to: p.toAddress, ttlMs: FINISH_TTL_MS,
      what: `Finish your exchange trade · ${(c.trade.pair ?? "").replace("_", "/")}. The other side already paid you; this sends the ${getLeg(leg).symbol} you still owe.`,
      meta: { ...tapTermsOf(c.trade, payer), finish_request: "1" },
    });
  } catch (e) {
    return { ok: false, message: `Not sent: ${e instanceof Error ? e.message : "the approval request failed."}` };
  }
  await supabaseAdmin.from("trade_events").insert({ trade_id: tradeId, actor_id: adminId, event: "finish_requested", detail: { leg, amount: p.amount } });
  return { ok: true, message: `Approval request sent. It stays open for 24 hours; the trade finishes on its own once they approve.` };
}

async function finishFromOrderApproval(
  adminId: string, tradeId: string,
  trade: { id: string; side: string; price: number | string; taker_id: string | null; maker_id: string | null; taker_order_id: string | null; maker_order_id: string | null },
  leg: LegId, payer: string, amount: number, to: string,
): Promise<{ ok: boolean; message: string } | null> {
  // An earlier "Ask to finish" request would be a second live approval for this leg: close it first.
  const { data: open } = await supabaseAdmin.from("send_approvals").select("id").eq("purpose", "trade_leg").eq("ref_id", tradeId)
    .in("status", ["pending", "approved"]).eq("meta->>finish_request", "1");
  if (open?.length) {
    const { cancelApprovals } = await import("@/lib/pocket-send/approvals.server");
    await cancelApprovals({ purpose: "trade_leg", refId: tradeId }, "Replaced: the team finished this trade with your original order approval.");
  }
  const { fillApprovalFromOrder } = await import("@/lib/order-approval/order-approval.server");
  const got = await fillApprovalFromOrder(trade, leg, payer, { amount, to });
  if (got.kind !== "approved") return null;
  const { data: moved } = await supabaseAdmin.from("trades").update({ status: "both_funded" }).eq("id", tradeId).eq("status", "disputed").not("settle_started_at", "is", null).select(TRADE_COLS);
  const t = moved?.[0];
  if (!t) return { ok: false, message: "The trade changed meanwhile. Refresh and look again." };
  await supabaseAdmin.from("trade_events").insert({ trade_id: tradeId, actor_id: adminId, event: "finish_resumed", detail: { leg, amount, from_order_approval: String(got.row.meta?.["order_approval_id"] ?? "") } });
  const { advanceOne } = await import("@/lib/settle/confirm.server");
  await advanceOne(t as never).catch((e) => console.error("[finish]", tradeId, e instanceof Error ? e.message : e));
  return { ok: true, message: "Sending now with the member's original order approval. The trade finishes once the payment confirms." };
}

/** The member approved a team "Ask to finish": hand the trade back to the settlement watcher. */
export async function resumeFinishRequest(tradeId: string) {
  const { data: ap } = await supabaseAdmin.from("send_approvals").select("id, leg, meta, expires_at").eq("purpose", "trade_leg").eq("ref_id", tradeId).eq("status", "approved").maybeSingle();
  if (!ap || (ap.meta as Record<string, unknown> | null)?.["finish_request"] !== "1" || Date.parse(ap.expires_at) <= Date.now()) return;
  const { data: moved } = await supabaseAdmin.from("trades").update({ status: "both_funded" }).eq("id", tradeId).eq("status", "disputed").not("settle_started_at", "is", null).select(TRADE_COLS);
  const t = moved?.[0];
  if (!t) return;
  await supabaseAdmin.from("trade_events").insert({ trade_id: tradeId, actor_id: null, event: "finish_resumed", detail: { leg: ap.leg } });
  const { advanceOne } = await import("@/lib/settle/confirm.server");
  await advanceOne(t as never).catch((e) => console.error("[finish]", tradeId, e instanceof Error ? e.message : e));
}

/** Call off a held trade where nothing was ever sent. */
export async function callOff(adminId: string, tradeId: string): Promise<{ ok: boolean; message: string }> {
  const c = await caseFor(tradeId);
  if (!c) throw new Error("Trade not found.");
  if (c.trade.status !== "disputed" || c.file.action.kind !== "call_off") return { ok: false, message: "Only held trades where nothing was sent can be called off." };
  const [{ data: sent }, { data: txs }] = await Promise.all([
    supabaseAdmin.from("escrows").select("id").eq("trade_id", tradeId).not("release_txid", "is", null),
    supabaseAdmin.from("send_approvals").select("id").eq("purpose", "trade_leg").eq("ref_id", tradeId).not("txid", "is", null),
  ]);
  if (sent?.length || txs?.length) return { ok: false, message: "A payment reference exists for this trade, so it can't be called off. Check payments first." };
  const { data: moved } = await supabaseAdmin.from("trades").update({ status: "timed_out" }).eq("id", tradeId).eq("status", "disputed").select("id");
  if (!moved?.length) return { ok: false, message: "The trade changed meanwhile. Refresh and look again." };
  await supabaseAdmin.from("escrows").update({ claimed_at: null }).eq("trade_id", tradeId).is("release_txid", null);
  // Audit CO1: same cleanup as every other cancel path — give the fill back to both orders, end the trade's approvals.
  const t = c.trade as unknown as { maker_order_id: string | null; taker_order_id: string | null; amount: number | string };
  const { restoreFills } = await import("@/lib/autosettle.server");
  await restoreFills([t.maker_order_id, t.taker_order_id], Number(t.amount));
  const { cancelApprovals, voidReservedApprovals } = await import("@/lib/pocket-send/approvals.server");
  await cancelApprovals({ purpose: "trade_leg", refId: tradeId }, "The trade was called off by the team: nothing was sent.");
  await voidReservedApprovals(tradeId, "The trade was called off by the team before this side was sent.");
  await supabaseAdmin.from("trade_events").insert({ trade_id: tradeId, actor_id: adminId, event: "admin_called_off", detail: { body: "Called off by the team: nothing was sent by either side." } });
  return { ok: true, message: "Called off. Both members keep their coins and can place the order again." };
}

export { causeFromError };
