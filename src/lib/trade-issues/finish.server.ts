/**
 * Team tools for held exchange trades (Admin → Team issues). Rules in diagnose.ts (tested).
 * - askToFinish: first uses the member's still-live order approval for the exact owed side;
 *   otherwise requests ONE fresh approval. Settlement retains its usual send guards.
 * - callOff: only when no side was ever sent; nothing is owed.
 * Never resets an ended approval or widens the member's authorized terms.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getLeg, type LegId } from "@/lib/chains";
import { delivererOf, legAmount, legRole, receiverOf, type TradeShape } from "@/lib/leg-roles";
import { causeFromError, diagnoseTrade, type CaseEvent, type CaseFile, type CaseLeg } from "./diagnose";
import { guardIssueAction, recoverOrderFinish } from "./finish-recovery";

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
  return withIssueAction(tradeId, (token) => askToFinishClaimed(adminId, tradeId, token));
}

export async function withIssueAction(tradeId: string, run: (token: string) => Promise<{ ok: boolean; message: string }>) {
  const token = crypto.randomUUID();
  const guarded = await guardIssueAction({
    claim: async () => {
      const { data, error } = await supabaseAdmin.rpc("claim_trade_issue_action", { _trade: tradeId, _token: token });
      if (error) throw new Error("Couldn't check whether the team is already handling this trade. Refresh and try again.");
      return data === true;
    },
    release: async () => {
      const { error } = await supabaseAdmin.rpc("release_trade_issue_action", { _trade: tradeId, _token: token });
      if (error) console.error("[finish] action release failed");
    },
    run: () => run(token),
  });
  return guarded.claimed ? guarded.result : { ok: false, message: "Another team action is running, or this trade is no longer on hold. Refresh before trying again." };
}

async function askToFinishClaimed(adminId: string, tradeId: string, token: string): Promise<{ ok: boolean; message: string }> {
  const c = await caseFor(tradeId);
  if (!c) throw new Error("Trade not found.");
  if (c.trade.status !== "disputed") return { ok: false, message: "Only held trades can be finished this way." };
  if (c.file.action.kind === "call_off") return restartUnsignedHeldTrade(adminId, tradeId, token, c.trade);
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
  // Audit SI1 follow-up: a side whose dead payment was archived already used its order approval
  // once; the replacement always needs the member's own fresh tap. Unreadable → refuse.
  const { data: owedSide, error: sideError } = await supabaseAdmin.from("escrows").select("id").eq("trade_id", tradeId).eq("leg", leg as never).maybeSingle();
  if (sideError || !owedSide) return { ok: false, message: "Couldn't read this side of the trade. Nothing was sent." };
  const { replacedSides } = await import("./replace-dead.server");
  const replaced = (await replacedSides([tradeId])).has(owedSide.id);
  const viaOrder = replaced ? null : await finishFromOrderApproval(adminId, tradeId, token, c.trade as never, leg, payer, p.amount, p.toAddress);
  if (viaOrder) return viaOrder;
  const { requestSendApproval } = await import("@/lib/pocket-send/approvals.server");
  try {
    await requestSendApproval({
      userId: payer, linkId: s.link.id, purpose: "trade_leg", refId: tradeId, leg, amount: p.amount,
      from: p.fromAddress, to: p.toAddress, ttlMs: FINISH_TTL_MS,
      what: replaced
        ? `Finish your exchange trade · ${(c.trade.pair ?? "").replace("_", "/")}. The other side already paid you. Your first ${getLeg(leg).symbol} payment never reached the network and can never arrive, so this sends the ${getLeg(leg).symbol} you still owe, once.`
        : `Finish your exchange trade · ${(c.trade.pair ?? "").replace("_", "/")}. The other side already paid you; this sends the ${getLeg(leg).symbol} you still owe.`,
      meta: { ...tapTermsOf(c.trade, payer), finish_request: "1" },
      replaceExisting: false,
    });
  } catch (e) {
    return { ok: false, message: `Not sent: ${e instanceof Error ? e.message : "the approval request failed."}` };
  }
  await supabaseAdmin.from("trade_events").insert({ trade_id: tradeId, actor_id: adminId, event: "finish_requested", detail: { leg, amount: p.amount } });
  return { ok: true, message: `Approval request sent. It stays open for 24 hours; the trade finishes on its own once they approve.` };
}

/** Both sides unpaid: fence the abandoned worker, derive BOTH taps, then restart normally. */
async function restartUnsignedHeldTrade(adminId: string, tradeId: string, token: string, trade: TradeShape & { id: string }) {
  const { data: full, error } = await supabaseAdmin.from("trades").select(TRADE_COLS).eq("id", tradeId).maybeSingle();
  if (error || !full) throw new Error("Couldn't read this trade. Nothing was restarted.");
  const { data: esc, error: escrowError } = await supabaseAdmin.from("escrows").select("leg").eq("trade_id", tradeId);
  if (escrowError || esc?.length !== 2) throw new Error("Couldn't verify both trade sides. Nothing was restarted.");
  const { recoverUnsignedTrade } = await import("@/lib/settle/unsigned-restart");
  const { fenceUnsignedTrade } = await import("@/lib/settle/unsigned-restart.server");
  const { previewPocketLeg } = await import("@/lib/pocket-send/trade.server");
  const members = [trade.maker_id, trade.taker_id].filter((id): id is string => !!id);
  const { data: profiles, error: profileError } = await supabaseAdmin.from("profiles").select("id, trading_frozen_at").in("id", members);
  if (profileError || members.length !== 2 || profiles?.length !== 2) throw new Error("Couldn't verify both paying members. Nothing was restarted.");
  const { fillApprovalFromOrder } = await import("@/lib/order-approval/order-approval.server");
  let problem = "One of the original order approvals is no longer available.";
  const result = await recoverUnsignedTrade({
    fence: () => fenceUnsignedTrade(tradeId),
    prepare: async () => {
      // A cut-off prior recovery may have derived only one side. Close only its live
      // order-derived rows before recalculating caps, never old used/error history.
      const { data: previous, error } = await supabaseAdmin.from("send_approvals").select("id, meta")
        .eq("purpose", "trade_leg").eq("ref_id", tradeId).in("status", ["pending", "approved"]);
      if (error || !previous) throw new Error("Couldn't check earlier recovery approvals. Nothing was restarted.");
      if (previous.some(a => typeof (a.meta as Record<string, unknown> | null)?.["order_approval_id"] !== "string")) throw new Error("Another approval request needs a team check before this trade can restart.");
      for (const a of previous) {
        const { data: closed, error } = await supabaseAdmin.rpc("cancel_trade_issue_approval", { _trade: tradeId, _token: token, _approval: a.id, _why: "An unfinished unsigned recovery is being retried under the original order approval." });
        if (error || closed !== true) throw new Error("An earlier approval changed. Refresh before retrying this trade.");
      }
    },
    derive: async side => {
      const leg = esc[side]!.leg as LegId;
      const payer = delivererOf(trade, legRole(trade.pair, leg));
      if (!payer || profiles.some(p => p.trading_frozen_at != null)) { problem = "A paying member needs a team review."; return null; }
      const p = await previewPocketLeg(payer, tradeId, leg);
      if (!p.ready || !p.toAddress) { problem = p.reason ?? "The pocket isn't ready to pay."; return null; }
      const got = await fillApprovalFromOrder(full, leg, payer, { amount: p.amount, to: p.toAddress });
      if (got.kind !== "approved") { if (got.kind === "problem") problem = got.reason; return null; }
      return got.row;
    },
    cancel: async approval => {
      const { error } = await supabaseAdmin.rpc("cancel_trade_issue_approval", { _trade: tradeId, _token: token, _approval: approval.id, _why: "The unsigned trade could not restart; this new derived approval is closed." });
      if (error) throw new Error("Couldn't close an unused approval. The trade needs a team check.");
    },
    transition: async () => {
      // Re-check after live balances/approval derivation; only our still-live staff lease may restart.
      if (!(await fenceUnsignedTrade(tradeId))) return false;
      const { data, error } = await supabaseAdmin.from("trades").update({ status: "matched", settle_started_at: null })
        .eq("id", tradeId).eq("status", "disputed").eq("issue_action_token", token).gt("issue_action_until", new Date().toISOString()).select("id");
      if (error) throw new Error("Couldn't restart the trade. Refresh to check its status.");
      return data?.length === 1;
    },
    record: async () => {
      const { error } = await supabaseAdmin.from("trade_events").insert({ trade_id: tradeId, actor_id: adminId, event: "unsigned_trade_restarted", detail: { original_order_approvals: true, same_terms: true } });
      if (error) throw new Error("The trade restarted, but its team note couldn't be saved. Check its progress before retrying.");
      const { notifyUser } = await import("@/lib/telegram.server");
      for (const member of [trade.maker_id, trade.taker_id]) if (member) await notifyUser(member, "notify_settlement", `Seeds' team restarted trade ${tradeId.slice(0, 8)} under your original approved terms. This is a restart notice, not confirmation of payment. Follow its progress: https://seeds.honest.money/activity`).catch(() => console.error("[unsigned-restart] notice delivery failed"));
    },
    send: async () => {
      const { autoSettleTrades } = await import("@/lib/autosettle.server");
      await autoSettleTrades([tradeId]);
    },
  });
  return { ok: result === "restarted", message: result === "restarted" ? "Restarted using both members' original order approvals. The trade finishes only after both payments confirm." : result === "approval_unavailable" ? `Not restarted: ${problem}` : "Not restarted: the trade changed, a worker is still active, or payment evidence needs checking." };
}

async function finishFromOrderApproval(
  adminId: string, tradeId: string, token: string,
  trade: { id: string; side: string; price: number | string; taker_id: string | null; maker_id: string | null; taker_order_id: string | null; maker_order_id: string | null },
  leg: LegId, payer: string, amount: number, to: string,
): Promise<{ ok: boolean; message: string } | null> {
  const result = await recoverOrderFinish({
    closePrevious: async () => {
      // Keep this before derivation so the old request no longer consumes the order cap.
      const { data: open, error } = await supabaseAdmin.from("send_approvals").select("id, telegram_chat_id, telegram_message_id").eq("purpose", "trade_leg").eq("ref_id", tradeId)
        .in("status", ["pending", "approved"]).eq("meta->>finish_request", "1");
      if (error) throw new Error("Couldn't check the previous finish request. Refresh and try again.");
      for (const previous of open ?? []) {
        const why = "The team is checking how to finish this trade. This earlier request is closed; watch for the next update.";
        const { data: closed, error: closeError } = await supabaseAdmin.rpc("cancel_trade_issue_approval", { _trade: tradeId, _token: token, _approval: previous.id, _why: why });
        if (closeError) throw new Error("Couldn't close the previous finish request. Refresh and check this trade.");
        if (closed && previous.telegram_chat_id && previous.telegram_message_id) {
          const { telegramCall } = await import("@/lib/telegram.server");
          await telegramCall("editMessageText", { chat_id: previous.telegram_chat_id, message_id: previous.telegram_message_id, text: why }).catch(() => {});
        }
      }
    },
    derive: async () => {
      const { fillApprovalFromOrder } = await import("@/lib/order-approval/order-approval.server");
      const got = await fillApprovalFromOrder(trade, leg, payer, { amount, to });
      return got.kind === "approved" ? got.row : null;
    },
    resume: async () => {
      const { data: moved, error } = await supabaseAdmin.rpc("transition_trade_issue_action", { _trade: tradeId, _token: token, _status: "both_funded" });
      if (error) throw new Error("Couldn't restart the trade. Refresh and check its status.");
      if (!moved) return null;
      const { data: trade, error: readError } = await supabaseAdmin.from("trades").select(TRADE_COLS).eq("id", tradeId).maybeSingle();
      if (readError) throw new Error("The trade restarted, but couldn't be read back. Refresh to check its progress.");
      return trade;
    },
    cancelDerived: async (approval) => {
      // The database atomically checks action ownership and trade state before touching the exact unsent row.
      const { error } = await supabaseAdmin.rpc("cancel_trade_issue_approval", { _trade: tradeId, _token: token, _approval: approval.id,
        _why: "The trade could not be restarted; this derived approval was closed." });
      if (error) throw new Error("Couldn't close the unused approval. The team needs to check this trade before retrying.");
    },
    recordResume: async (approval) => {
      await supabaseAdmin.from("trade_events").insert({ trade_id: tradeId, actor_id: adminId, event: "finish_resumed", detail: { leg, amount, from_order_approval: String(approval.meta?.["order_approval_id"] ?? "") } });
    },
    notify: async () => {
      const { notifyUser } = await import("@/lib/telegram.server");
      await notifyUser(payer, "notify_settlement", `Seeds' team restarted trade ${tradeId.slice(0, 8)} using your original order approval. Seeds will attempt the ${amount} ${getLeg(leg).symbol} payment you still owe under the same approved terms. This is a restart notice, not confirmation that the payment arrived. Follow its progress: https://seeds.honest.money/activity`);
    },
    advance: async (t) => {
      const { advanceOne } = await import("@/lib/settle/confirm.server");
      await advanceOne(t as never).catch((e) => console.error("[finish]", tradeId, e instanceof Error ? e.message : e));
    },
  });
  if (result === "unavailable") return null;
  if (result === "changed") return { ok: false, message: "The trade changed meanwhile. Refresh and look again." };
  return { ok: true, message: "Sending now with the member's original order approval. The trade finishes once the payment confirms." };
}

/** The member approved a team "Ask to finish": hand the trade back to the settlement watcher. */
export async function resumeFinishRequest(tradeId: string) {
  const { data: ap } = await supabaseAdmin.from("send_approvals").select("id, leg, meta, expires_at").eq("purpose", "trade_leg").eq("ref_id", tradeId).eq("status", "approved").maybeSingle();
  if (!ap || (ap.meta as Record<string, unknown> | null)?.["finish_request"] !== "1" || Date.parse(ap.expires_at) <= Date.now()) return;
  // Lock/check the same approval together with the trade transition: cleanup and the callback cannot both win.
  const { data: moved, error } = await supabaseAdmin.rpc("resume_trade_finish_request", { _trade: tradeId, _approval: ap.id });
  if (error) throw new Error("Couldn't restart the approved finish request. The team needs to check this trade.");
  if (!moved) return;
  const { data: t } = await supabaseAdmin.from("trades").select(TRADE_COLS).eq("id", tradeId).maybeSingle();
  if (!t) return;
  await supabaseAdmin.from("trade_events").insert({ trade_id: tradeId, actor_id: null, event: "finish_resumed", detail: { leg: ap.leg } });
  const { advanceOne } = await import("@/lib/settle/confirm.server");
  await advanceOne(t as never).catch((e) => console.error("[finish]", tradeId, e instanceof Error ? e.message : e));
}

/** Call off a held trade where nothing was ever sent. */
export async function callOff(adminId: string, tradeId: string): Promise<{ ok: boolean; message: string }> {
  return withIssueAction(tradeId, (token) => callOffClaimed(adminId, tradeId, token));
}

async function callOffClaimed(adminId: string, tradeId: string, token: string): Promise<{ ok: boolean; message: string }> {
  const c = await caseFor(tradeId);
  if (!c) throw new Error("Trade not found.");
  if (c.trade.status !== "disputed" || c.file.action.kind !== "call_off") return { ok: false, message: "Only held trades where nothing was sent can be called off." };
  const [{ data: sent }, { data: txs }] = await Promise.all([
    supabaseAdmin.from("escrows").select("id").eq("trade_id", tradeId).not("release_txid", "is", null),
    supabaseAdmin.from("send_approvals").select("id").eq("purpose", "trade_leg").eq("ref_id", tradeId).not("txid", "is", null),
  ]);
  if (sent?.length || txs?.length) return { ok: false, message: "A payment reference exists for this trade, so it can't be called off. Check payments first." };
  const { data: moved, error: moveError } = await supabaseAdmin.rpc("transition_trade_issue_action", { _trade: tradeId, _token: token, _status: "timed_out" });
  if (moveError) throw new Error("Couldn't call this trade off. Refresh and check its status.");
  if (!moved) return { ok: false, message: "The trade changed meanwhile, or payment evidence needs review. Refresh and look again." };
  // The fenced transition also cleared unsigned worker claims and released this trade's reservations.
  // Audit CO1: same cleanup as every other cancel path — give the fill back to both orders, end the trade's approvals.
  const t = c.trade as unknown as { maker_order_id: string | null; taker_order_id: string | null; amount: number | string };
  const { restoreFills } = await import("@/lib/autosettle.server");
  await restoreFills([t.maker_order_id, t.taker_order_id], Number(t.amount));
  const { cancelApprovals, voidReservedApprovals } = await import("@/lib/pocket-send/approvals.server");
  await cancelApprovals({ purpose: "trade_leg", refId: tradeId }, "The trade was called off by the team: nothing was sent.");
  await voidReservedApprovals(tradeId, "The trade was called off by the team before this side was sent.");
  await supabaseAdmin.from("trade_events").insert({ trade_id: tradeId, actor_id: adminId, event: "admin_called_off", detail: { body: "Called off by the team: nothing was sent by either side." } });
  return { ok: true, message: "Called off. Both members keep their coins. Limit orders are back on the order book for the unfilled amount; market orders are cancelled." };
}

export { causeFromError };
