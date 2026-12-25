/**
 * "Send from my pocket?" approvals over Telegram.
 *
 * Every ordinary send from an HME pocket is preceded by one row in send_approvals
 * and one Telegram message with signed Approve / Decline buttons. A send may happen
 * only by spending (status approved → used) the live approval for exactly that coin,
 * amount and destination, from the same wallet link, before it expires. The narrow
 * P2P emergency exception inserts a system authorization marked forced_by_admin,
 * needs_tap=false, only after the fresh-admin-code and Seeds-system-error checks.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getLeg, type LegId } from "@/lib/chains";
import { APPROVAL_TTL_MS, approvalMatches, approvalMetaMatches, approvalTapDecision, parseApprovalData, type ApprovalChoice } from "./rules";

/**
 * trade_leg / p2p_release: settlement sends. swap_out: a swap paying out to an outside address (audit 2026-11-19 H2).
 * dex_swap: a Uniswap / PancakeSwap / PulseX swap from the member's pocket back into the same pocket.
 * withdrawal: a Seeds-signed withdrawal to an outside address (src/lib/withdraw/); the tap starts its hold.
 * two_step: one tap for both hops of a two-step swap (src/lib/two-step/), own pocket to own pocket.
 * order: one tap when an exchange order is placed; it pays every fill of that order (src/lib/order-approval/).
 */
export type ApprovalPurpose = "trade_leg" | "p2p_release" | "swap_out" | "dex_swap" | "withdrawal" | "two_step" | "loan_collateral" | "loan_funding" | "loan_repay" | "order" | "relay_swap" | "hype_chain" | "wrapped_chain" | "token_launch" | "evm_bridge";

export type ApprovalRow = {
  id: string;
  user_id: string;
  link_id: string;
  purpose: ApprovalPurpose;
  ref_id: string;
  leg: string;
  asset: string;
  amount: number;
  from_address: string;
  to_address: string;
  status: string;
  meta: Record<string, unknown>;
  expires_at: string;
  telegram_chat_id: string | null;
  telegram_message_id: number | null;
  needs_pin: boolean;
  needs_tap: boolean;
  pin_verified_at: string | null;
  tap_verified_at: string | null;
};

const COLS =
  "id, user_id, link_id, purpose, ref_id, leg, asset, amount, from_address, to_address, status, meta, expires_at, telegram_chat_id, telegram_message_id, needs_pin, needs_tap, pin_verified_at, tap_verified_at";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const fmt = (n: number) => Number(n).toLocaleString("en-US", { maximumFractionDigits: 8 });

function norm(r: Record<string, unknown>): ApprovalRow {
  return { ...(r as unknown as ApprovalRow), amount: Number(r.amount), meta: (r.meta ?? {}) as Record<string, unknown> };
}

/** The newest approval per leg for one send purpose (live or finished). */
export async function latestApprovals(purpose: ApprovalPurpose, refId: string): Promise<Record<string, ApprovalRow>> {
  const { data } = await supabaseAdmin
    .from("send_approvals")
    .select(COLS)
    .eq("purpose", purpose)
    .eq("ref_id", refId)
    .order("created_at", { ascending: false });
  const out: Record<string, ApprovalRow> = {};
  for (const r of data ?? []) if (!out[r.leg]) out[r.leg] = norm(r);
  // A pending tap past its time counts as expired even before the sweeper runs.
  for (const r of Object.values(out)) {
    if ((r.status === "pending" || r.status === "approved") && Date.parse(r.expires_at) <= Date.now()) {
      await supabaseAdmin.from("send_approvals").update({ status: "expired", decided_at: new Date().toISOString() })
        .eq("id", r.id).in("status", ["pending", "approved"]);
      r.status = "expired";
    }
  }
  return out;
}

/**
 * Ask the member to approve one send. Idempotent: an existing live request for the
 * same send is returned (or replaced if the amount/destination changed).
 */
export async function requestSendApproval(p: {
  userId: string;
  linkId: string;
  purpose: ApprovalPurpose;
  refId: string;
  /** Settlement leg id, or the swap coin id for swap_out. */
  leg: string;
  /** Coin symbol shown and stored; defaults to the settlement leg's symbol. */
  asset?: string;
  amount: number;
  from: string;
  to: string;
  /** One line describing what this is for, e.g. "Exchange trade · TXC/TSD". */
  what: string;
  /** Shown in bold above the buttons, e.g. a far-from-market price (audit R1). */
  warning?: string;
  meta?: Record<string, unknown>;
  /** Full message text (HTML) instead of the standard "Approve this send?" layout (order taps). */
  text?: string;
  /** How long the member has to tap; defaults to APPROVAL_TTL_MS. */
  ttlMs?: number;
  /** Wording of the approve button (one-tap P2P says "Tap to Approve"); the signed data is unchanged. */
  approveLabel?: string;
  /** Team recovery must not replace another worker's live approval, including after a lease overrun. */
  replaceExisting?: boolean;
  /** P2P checks every new or reused row under its trade lock before any member is notified. */
  afterInsert?: (row: ApprovalRow) => Promise<void>;
}): Promise<ApprovalRow> {
  const validate = async (row: ApprovalRow) => {
    if (!p.afterInsert) return;
    try {
      await p.afterInsert(row);
    } catch (e) {
      await supabaseAdmin.from("send_approvals").update({ status: "cancelled", decided_at: new Date().toISOString(), error: "Trade state changed before this request could be used" }).eq("id", row.id).eq("status", "pending");
      throw e;
    }
  };
  const { data: live } = await supabaseAdmin
    .from("send_approvals")
    .select(COLS)
    .eq("purpose", p.purpose)
    .eq("ref_id", p.refId)
    .eq("leg", p.leg)
    .in("status", ["pending", "approved"])
    .maybeSingle();
  if (live) {
    const row = norm(live);
    const { approvalMetaMatches, replacesLostOneTap } = await import("./rules");
    const wantMeta = p.meta ? Object.fromEntries(Object.entries(p.meta).filter(([, v]) => typeof v === "string")) as Record<string, string> : undefined;
    const same = row.user_id === p.userId && row.link_id === p.linkId && Math.abs(row.amount - p.amount) <= 1e-8 && row.from_address === p.from && row.to_address === p.to
      && (!p.asset || row.asset === p.asset)
      // A trade tap is bound to the side and price it showed (audit R1); other purposes keep their own checks.
      && (p.purpose !== "trade_leg" || approvalMetaMatches(row.meta, wantMeta));
    const lostOneTap = same && Date.parse(row.expires_at) > Date.now() && replacesLostOneTap(row, p.meta);
    if (same && Date.parse(row.expires_at) > Date.now() && !lostOneTap) {
      await validate(row);
      return row;
    }
    if (lostOneTap) {
      // Audit OT2: only a still-untapped row is cancelled; if it was tapped meanwhile the insert below finds it and reuses it.
      await supabaseAdmin.from("send_approvals").update({ status: "cancelled", decided_at: new Date().toISOString(), error: "Replaced by the seller's request from the trade page" })
        .eq("id", row.id).eq("status", "pending");
    } else {
      if (p.replaceExisting === false) throw new Error("This trade already has an approval being handled. Refresh and check its progress.");
      await supabaseAdmin.from("send_approvals").update({ status: Date.parse(row.expires_at) > Date.now() ? "cancelled" : "expired", decided_at: new Date().toISOString(), error: "Replaced by a new request" })
        .eq("id", row.id).in("status", ["pending", "approved"]);
    }
  }

  // The member's chosen approval (Bobby, Dec 1): Seeds PIN, Telegram tap, or both. Testers only for PIN.
  const { approvalSetup } = await import("@/lib/approval-pin/method.server");
  const { approvalFactors } = await import("@/lib/approval-pin/rules");
  const setup = await approvalSetup(p.userId);
  const factors = approvalFactors(setup.method, p.purpose);
  let chatId = "";
  if (factors.tap) {
    const { data: prof } = await supabaseAdmin.from("profiles").select("telegram_chat_id, telegram_verified").eq("id", p.userId).maybeSingle();
    chatId = prof?.telegram_verified ? String(prof.telegram_chat_id ?? "") : "";
    if (!chatId) throw new Error("Connect Telegram (Account → Alerts). Every send from your pocket waits for your tap in Telegram.");
    // H1b: only a confirmed chat may approve sends (a chat added from a stolen session must not).
    const { chatTrusted } = await import("@/lib/step-up/step-up.server");
    if (!(await chatTrusted(p.userId, chatId))) {
      const { TELEGRAM_UNCONFIRMED } = await import("./rules");
      throw new Error(TELEGRAM_UNCONFIRMED);
    }
  }
  if (factors.pin && setup.lockedUntil) throw new Error("Your Seeds PIN is locked for up to an hour after 5 wrong tries. Nothing was sent.");

  const symbol = p.asset ?? getLeg(p.leg as LegId).symbol;
  const { data: ins, error } = await supabaseAdmin
    .from("send_approvals")
    .insert({
      user_id: p.userId, link_id: p.linkId, purpose: p.purpose, ref_id: p.refId, leg: p.leg, asset: symbol,
      amount: p.amount, from_address: p.from, to_address: p.to,
      // prompt: what the Seeds PIN box shows (extra meta keys never affect matching, which checks a subset).
      meta: { ...(p.meta ?? {}), ...(factors.pin ? { prompt: p.what, ...(p.warning ? { prompt_warning: p.warning } : {}) } : {}) } as never,
      expires_at: new Date(Date.now() + (p.ttlMs ?? APPROVAL_TTL_MS)).toISOString(), telegram_chat_id: chatId || null,
      needs_pin: factors.pin, needs_tap: factors.tap,
    })
    .select(COLS)
    .single();
  if (error) {
    // Lost a race with an identical request: use that one.
    if (/send_approvals_one_live|duplicate/i.test(error.message)) {
      const { data: again } = await supabaseAdmin.from("send_approvals").select(COLS)
        .eq("purpose", p.purpose).eq("ref_id", p.refId).eq("leg", p.leg).in("status", ["pending", "approved"]).maybeSingle();
      if (again) {
        const row = norm(again);
        await validate(row);
        return row;
      }
    }
    throw new Error(error.message);
  }
  const row = norm(ins);
  await validate(row);
  // PIN only: no Telegram message; the member enters their PIN in the box Seeds shows.
  if (!factors.tap) return row;

  const { approvalButtonData } = await import("./rules");
  const { telegramActionKey, telegramCall } = await import("@/lib/telegram.server");
  const key = await telegramActionKey();
  const mins = Math.round((p.ttlMs ?? APPROVAL_TTL_MS) / 60_000);
  const { ttlWords } = await import("@/lib/p2p-one-tap");
  const text = p.text ? `${p.text}\nThis request ends in ${ttlWords(p.ttlMs ?? APPROVAL_TTL_MS)}.` :
    `🔐 <b>Approve this send?</b>\n` +
    `<b>${fmt(p.amount)} ${esc(symbol)}</b> from your trading pocket\n` +
    `to <code>${esc(p.to)}</code>\n` +
    `${esc(p.what)}\n\n` +
    (p.warning ? `⚠️ <b>${esc(p.warning)}</b>\n\n` : "") +
    `Nothing moves until you tap Approve. This request ends in ${mins} minutes.\n` +
    `If you didn't start this, tap Decline and check your account.`;
  const fullText = factors.pin ? `${text}\n\n🔢 After you tap Approve, enter your Seeds PIN on Seeds too.` : text;
  try {
    const sent = (await telegramCall("sendMessage", {
      chat_id: chatId, text: fullText, parse_mode: "HTML",
      reply_markup: { inline_keyboard: [[
        { text: p.approveLabel ?? "✅ Approve", callback_data: await approvalButtonData(key, "yes", row.id, p.userId) },
        { text: "Decline", callback_data: await approvalButtonData(key, "no", row.id, p.userId) },
      ]] },
    })) as { message_id?: number } | undefined;
    if (sent?.message_id) {
      await supabaseAdmin.from("send_approvals").update({ telegram_message_id: sent.message_id }).eq("id", row.id);
      row.telegram_message_id = sent.message_id;
    }
  } catch (e) {
    // No message, no way to approve: close the request now rather than leave it hanging.
    await supabaseAdmin.from("send_approvals").update({ status: "cancelled", decided_at: new Date().toISOString(), error: "Telegram message failed" })
      .eq("id", row.id).eq("status", "pending");
    throw new Error(`We couldn't reach your Telegram to ask for approval: ${e instanceof Error ? e.message : "unknown error"}`);
  }
  return row;
}

/**
 * Spend the live approval for exactly this send. Atomic: only one caller can move it
 * from approved to used. Throws (nothing sent) if there is no matching approval.
 */
export async function spendApproval(p: {
  purpose: ApprovalPurpose;
  /** Look up by what it was for (settlement) … */
  refId?: string;
  /** … or by its own id (swap_out, where the Swap page holds the id). */
  id?: string;
  leg: string;
  userId: string;
  linkId: string;
  amount: number;
  from: string;
  to: string;
  /** Details that must also match what was approved (e.g. swap_out: receiving coin + protocol). */
  meta?: Record<string, string>;
}): Promise<ApprovalRow> {
  if (!p.refId && !p.id) throw new Error("No approval to spend. Nothing was sent.");
  let q = supabaseAdmin.from("send_approvals").select(COLS).eq("purpose", p.purpose).eq("leg", p.leg).eq("status", "approved");
  q = p.id ? q.eq("id", p.id) : q.eq("ref_id", p.refId!);
  const { data } = await q.maybeSingle();
  const row = data ? norm(data) : null;
  if (
    !row ||
    !approvalMatches(
      { status: row.status, expiresAtMs: Date.parse(row.expires_at), userId: row.user_id, linkId: row.link_id, leg: row.leg, amount: row.amount, fromAddress: row.from_address, toAddress: row.to_address },
      { userId: p.userId, linkId: p.linkId, leg: p.leg, amount: p.amount, fromAddress: p.from, toAddress: p.to, nowMs: Date.now() },
    ) ||
    !approvalMetaMatches(row.meta, p.meta)
  ) {
    throw new Error("This send hasn't been approved in Telegram (or the approval ended). Nothing was sent.");
  }
  const { data: claimed } = await supabaseAdmin
    .from("send_approvals")
    .update({ status: "used", used_at: new Date().toISOString() })
    .eq("id", row.id).eq("status", "approved").gt("expires_at", new Date().toISOString())
    .select("id");
  if (!claimed || claimed.length === 0) throw new Error("This approval was already used or just ended. Nothing was sent.");
  return { ...row, status: "used" };
}

/**
 * An exchange leg's approval that was spent when the trade started but hasn't been sent
 * yet (audit #3 A1: the second side is sent only after the first side confirms, which
 * can outlast the tap's 15 minutes). Matches the same user, link, amount and addresses;
 * once a txid or an error is recorded on it, it can never be used again. The link id may
 * differ after a re-link of the same pocket (same user + from address).
 */
export async function reservedApproval(p: {
  purpose: ApprovalPurpose; refId: string; leg: string; userId: string; linkId: string; amount: number; from: string; to: string;
}): Promise<ApprovalRow | null> {
  const { data } = await supabaseAdmin
    .from("send_approvals")
    .select(COLS)
    .eq("purpose", p.purpose).eq("ref_id", p.refId).eq("leg", p.leg)
    .eq("status", "used").is("txid", null).is("error", null)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!data) return null;
  const row = norm(data);
  // Trade a43eedbe: a re-link (same pocket 1106, so the same from address) mid-trade gave the
  // member a new link id and stranded the second side. The tap was the same member's for the
  // same pocket, amount and payee, so a re-link keeps it; a different pocket address still fails.
  const same = row.user_id === p.userId && Math.abs(row.amount - p.amount) <= 1e-8
    && row.from_address === p.from && row.to_address === p.to;
  return same ? row : null;
}

/** A trade stopped before its reserved sides were sent: mark those spent approvals so they can never be used. */
export async function voidReservedApprovals(tradeId: string, why: string) {
  await supabaseAdmin.from("send_approvals").update({ error: why.slice(0, 500) })
    .eq("purpose", "trade_leg").eq("ref_id", tradeId).eq("status", "used").is("txid", null).is("error", null);
}

export async function recordApprovalTx(id: string, txid: string) {
  const { data, error } = await supabaseAdmin.from("send_approvals").update({ txid }).eq("id", id).is("txid", null).select("id");
  if (error) throw new Error("Couldn't save the payment reference. Nothing more was sent.");
  if (!data?.length) {
    const { data: prior, error: readError } = await supabaseAdmin.from("send_approvals").select("txid").eq("id", id).maybeSingle();
    if (readError || prior?.txid !== txid) throw new Error("The payment reference could not be verified. Nothing more was sent.");
  }
}

export async function recordApprovalError(id: string, message: string) {
  const error = message.slice(0, 500);
  await supabaseAdmin.from("send_approvals").update({ error }).eq("id", id);
  await alertTeamOfFailedApproval(id, error);
}

/** Audit RF1: the team hears about every failed approved send. Best-effort; never throws or changes the send. */
async function alertTeamOfFailedApproval(id: string, error: string) {
  try {
    const { approvalFailureAlert, APPROVAL_ALERT_QUIET_MIN } = await import("./approval-alert");
    const { data: r } = await supabaseAdmin.from("send_approvals").select("id, purpose, ref_id, user_id, asset, amount, txid").eq("id", id).maybeSingle();
    if (!r) return;
    const since = new Date(Date.now() - APPROVAL_ALERT_QUIET_MIN * 60_000).toISOString();
    const { count, error: countError } = await supabaseAdmin.from("send_approvals").select("id", { count: "exact", head: true })
      .eq("purpose", r.purpose).eq("error", error).neq("id", id).gte("used_at", since);
    // An unreadable count alerts anyway: a repeat is better than silence.
    if (!countError && (count ?? 0) > 0) return;
    const { alertAdmins } = await import("@/lib/alerts.server");
    await alertAdmins(approvalFailureAlert({ id: r.id, purpose: r.purpose, refId: r.ref_id, userId: r.user_id, asset: r.asset, amount: r.amount, error, txid: r.txid }));
  } catch (e) { console.error("[approvals] team alert for a failed send didn't go out", e); }
}

/** Close live approvals (trade cancelled, link revoked…). Edits their Telegram message. */
export async function cancelApprovals(filter: { purpose?: ApprovalPurpose; refId?: string; linkId?: string; userId?: string }, why: string) {
  let q = supabaseAdmin.from("send_approvals").update({ status: "cancelled", decided_at: new Date().toISOString(), error: why.slice(0, 500) })
    .in("status", ["pending", "approved"]);
  if (filter.purpose) q = q.eq("purpose", filter.purpose);
  if (filter.refId) q = q.eq("ref_id", filter.refId);
  if (filter.linkId) q = q.eq("link_id", filter.linkId);
  if (filter.userId) q = q.eq("user_id", filter.userId);
  const { data } = await q.select(COLS);
  // Audit O2: an order whose approval ends comes off the book with it.
  const offBook = new Map<string, number>();
  for (const r of data ?? []) {
    await editApprovalMessage(norm(r), r.purpose === "order"
      ? `❌ <b>Order approval ended</b>\n${esc(why)}\n${r.meta && (r.meta as Record<string, unknown>)["approved"] === true ? "The order was taken off the book. Nothing more will be paid from it." : "Nothing was placed or sent."}`
      : `❌ <b>Send request closed</b>\n${esc(why)}\nNothing was sent.`);
    if (r.purpose === "order") {
      const { continueOrderRequest } = await import("@/lib/order-approval/order-approval.server");
      if (await continueOrderRequest(norm(r))) offBook.set(r.user_id, (offBook.get(r.user_id) ?? 0) + 1);
    }
  }
  // A revoke or Telegram change takes every resting order down at once: one note to the member's current chat.
  if (filter.linkId || filter.userId) {
    const { notifyUser } = await import("@/lib/telegram.server");
    for (const [userId, n] of offBook) {
      await notifyUser(userId, "notify_settlement_failed",
        `⚠ Seeds took ${n} open order${n === 1 ? "" : "s"} off the book\n${esc(why)} Orders need a live Telegram approval, so nothing more will trade or be sent from them. Re-place them on Seeds with one tap each: https://seeds.honest.money/activity`).catch(() => {});
    }
  }
  return (data ?? []).length;
}

/** One line naming what a request was for, used in every edited Telegram message. */
function describeRow(r: ApprovalRow): string {
  if (r.purpose === "order") {
    const line = typeof r.meta["line"] === "string" ? (r.meta["line"] as string) : `Exchange order paying up to ${fmt(r.amount)} ${r.asset}`;
    return esc(line);
  }
  return `${fmt(r.amount)} ${esc(r.asset)} to <code>${esc(r.to_address)}</code>`;
}

async function editApprovalMessage(r: ApprovalRow, text: string, keepButtons = false) {
  if (!r.telegram_chat_id || !r.telegram_message_id) return;
  const { telegramCall, telegramActionKey } = await import("@/lib/telegram.server");
  // Editing text without reply_markup removes the buttons; keep them while a tap is still needed (QA-0041).
  let reply_markup: unknown;
  if (keepButtons) {
    const { approvalButtonData } = await import("./rules");
    const key = await telegramActionKey();
    reply_markup = { inline_keyboard: [[
      { text: "✅ Approve", callback_data: await approvalButtonData(key, "yes", r.id, r.user_id) },
      { text: "Decline", callback_data: await approvalButtonData(key, "no", r.id, r.user_id) },
    ]] };
  }
  await telegramCall("editMessageText", { chat_id: r.telegram_chat_id, message_id: r.telegram_message_id, text, parse_mode: "HTML", ...(reply_markup ? { reply_markup } : {}) }).catch(() => {});
}

/** After a decision, move the thing it was for along (send, or cancel). Never throws. */
async function continueAfter(r: ApprovalRow) {
  // A swap_out send is finished by the member's open Swap page, which re-quotes and spends the approval.
  if (r.purpose === "swap_out" && !["tsd_route", "tsd_route_revision"].includes(String(r.meta["route_kind"] ?? ""))) return;
  try {
    if (r.purpose === "swap_out" && ["tsd_route", "tsd_route_revision"].includes(String(r.meta["route_kind"] ?? ""))) {
      const { continueTsdApproval } = await import("@/lib/xchain/tsd-approval.server");
      await continueTsdApproval(r.ref_id, r.user_id);
      return;
    }
    if (r.purpose === "withdrawal") {
      const { continueWithdrawal } = await import("@/lib/withdraw/withdraw.server");
      await continueWithdrawal(r);
      return;
    }
    if (r.purpose === "dex_swap") {
      const { advanceDexSwap } = await import("@/lib/dex/swap.server");
      await advanceDexSwap(r.ref_id);
      return;
    }
    if (r.purpose === "evm_bridge") {
      const { advanceEvmBridge } = await import("@/lib/evm-bridge/execution.server");
      await advanceEvmBridge(r.ref_id);
      return;
    }
    if (r.purpose === "wrapped_chain") {
      const { advanceWrappedChain } = await import("@/lib/wrapped-route/chain.server");
      await advanceWrappedChain(r.ref_id);
      return;
    }
    if (r.purpose === "hype_chain") {
      const { advanceHypeChain } = await import("@/lib/hype-chain/hype-chain.server");
      await advanceHypeChain(r.ref_id);
      return;
    }
    if (r.purpose === "relay_swap") {
      const { advanceRelaySwap } = await import("@/lib/relay/relay.server");
      await advanceRelaySwap(r.ref_id);
      return;
    }
    if (r.purpose === "loan_collateral" || r.purpose === "loan_funding" || r.purpose === "loan_repay") {
      const { continueLoanSend } = await import("@/lib/loans/loans.server");
      await continueLoanSend(r);
      return;
    }
    if (r.purpose === "two_step") {
      const { advanceTwoStep } = await import("@/lib/two-step/two-step.server");
      await advanceTwoStep(r.ref_id);
      return;
    }
    if (r.purpose === "order") {
      const { continueOrderRequest } = await import("@/lib/order-approval/order-approval.server");
      await continueOrderRequest(r);
      return;
    }
    if (r.purpose === "trade_leg" && (r.meta as Record<string, unknown> | null)?.["finish_request"] === "1") {
      const { resumeFinishRequest } = await import("@/lib/trade-issues/finish.server");
      await resumeFinishRequest(r.ref_id);
    } else if (r.purpose === "trade_leg") {
      const { autoSettleTrade } = await import("@/lib/autosettle.server");
      await autoSettleTrade(r.ref_id);
    } else {
      const { continueP2pRelease } = await import("@/lib/p2p.server");
      await continueP2pRelease(r.ref_id);
    }
  } catch (e) {
    console.error("[send-approval] continue failed", r.id, e);
  }
}

type CallbackQuery = { id?: string; data?: string; message?: { message_id?: number; chat?: { id?: number; type?: string } } };

/** Handle an Approve / Decline tap. Returns a short outcome label, or null if the button isn't ours. */
export async function handleApprovalTap(cq: CallbackQuery): Promise<string | null> {
  const parsed = parseApprovalData(cq.data);
  if (!parsed) return null;
  const { telegramActionKey, telegramCall } = await import("@/lib/telegram.server");
  const answer = (text: string, alert = false) =>
    cq.id ? telegramCall("answerCallbackQuery", { callback_query_id: cq.id, text, show_alert: alert }).catch(() => {}) : Promise.resolve();
  const chatId = cq.message?.chat?.id;

  const { data } = await supabaseAdmin.from("send_approvals").select(COLS).eq("id", parsed.approvalId).maybeSingle();
  const row = data ? norm(data) : null;
  const { data: owner } = row
    ? await supabaseAdmin.from("profiles").select("telegram_chat_id, telegram_verified").eq("id", row.user_id).maybeSingle()
    : { data: null };
  const { approvalSignatureOk } = await import("./rules");
  const decision = approvalTapDecision({
    choice: parsed.choice as ApprovalChoice,
    signatureOk: row ? await approvalSignatureOk(await telegramActionKey(), parsed, row.user_id) : false,
    privateChat: cq.message?.chat?.type === "private",
    tapChatId: String(chatId ?? ""),
    ownerChatId: owner?.telegram_chat_id ? String(owner.telegram_chat_id) : null,
    ownerChatVerified: owner?.telegram_verified === true && row != null
      && await (await import("@/lib/step-up/step-up.server")).chatTrusted(row.user_id, owner?.telegram_chat_id),
    status: row?.status ?? "missing",
    expiresAtMs: row ? Date.parse(row.expires_at) : 0,
    nowMs: Date.now(),
  });

  if (decision === "refuse" || !row) {
    await answer("This button isn't valid for this chat.", true);
    return "refused";
  }
  const what = describeRow(row);
  if (decision === "already_decided") {
    await answer(row.status === "used" ? "Already approved and sent." : `This request is already ${row.status}.`);
    return "already_decided";
  }
  if (decision === "expired") {
    await supabaseAdmin.from("send_approvals").update({ status: "expired", decided_at: new Date().toISOString() }).eq("id", row.id).eq("status", "pending");
    await editApprovalMessage(row, `⌛ <b>Send request ended</b>\n${what}\nIt wasn't approved in time, so nothing was sent.`);
    await answer("This request already ended. Nothing was sent.", true);
    await continueAfter(row);
    return "expired";
  }

  if (decision === "decline") {
    const { data: done } = await supabaseAdmin.from("send_approvals").update({ status: "declined", decided_at: new Date().toISOString() })
      .eq("id", row.id).eq("status", "pending").select("id");
    if (!done?.length) { await answer("This request was already decided."); return "already_decided"; }
    await editApprovalMessage(row, `🛑 <b>Declined</b>\n${what}\nNothing was sent.`);
    await answer("Declined. Nothing was sent.");
    await continueAfter(row);
    return "declined";
  }

  // Both chosen: the tap is recorded and the request waits for the PIN on Seeds.
  if (row.needs_pin && !row.pin_verified_at) {
    const { data: tapped } = await supabaseAdmin.from("send_approvals").update({ tap_verified_at: new Date().toISOString() })
      .eq("id", row.id).eq("status", "pending").is("tap_verified_at", null).gt("expires_at", new Date().toISOString()).select("id");
    if (!tapped?.length) { await answer("This request was already decided or ended."); return "already_decided"; }
    await editApprovalMessage(row, `👍 <b>Tap received</b>\n${what}\nNow enter your Seeds PIN on Seeds to finish. Nothing moves until you do.`);
    await answer("Tap received. Now enter your Seeds PIN on Seeds.");
    return "tapped";
  }
  return finishApproval({ ...row, tap_verified_at: row.tap_verified_at ?? new Date().toISOString() }, answer);
}

/** Every check the request needs has passed: re-check the sender, approve, and move the send along. */
async function finishApproval(row: ApprovalRow, answer: (text: string, alert?: boolean) => Promise<unknown>): Promise<string> {
  const what = describeRow(row);
  // Approve: re-check the sender is still allowed (same link, two-factor first, Telegram on).
  const why = await approveBlocker(row);
  if (why) {
    await supabaseAdmin.from("send_approvals").update({ status: "cancelled", decided_at: new Date().toISOString(), error: why.slice(0, 500) })
      .eq("id", row.id).eq("status", "pending");
    await editApprovalMessage(row, `❌ <b>Can't send</b>\n${what}\n${esc(why)}\nNothing was sent.`);
    await answer("Can't send right now. Nothing was sent.", true);
    await continueAfter(row);
    return "blocked";
  }
  // An order tap gets its working life here, in the same update (the DB allows this once, for orders only):
  // a limit order until it fills or is cancelled, a market order a few minutes to execute.
  let orderLife: Record<string, unknown> = {};
  if (row.purpose === "order") {
    const { ORDER_APPROVAL_LIFETIME_MS, ORDER_MARKET_RUN_MS } = await import("@/lib/order-approval/rules");
    const ms = row.meta["order_type"] === "market" ? ORDER_MARKET_RUN_MS : ORDER_APPROVAL_LIFETIME_MS;
    orderLife = { expires_at: new Date(Date.now() + ms).toISOString(), meta: { ...row.meta, approved: true } as never };
  }
  const stamps = row.needs_tap && row.tap_verified_at ? { tap_verified_at: row.tap_verified_at } : {};
  const { data: ok } = await supabaseAdmin.from("send_approvals").update({ status: "approved", decided_at: new Date().toISOString(), ...orderLife, ...stamps })
    .eq("id", row.id).eq("status", "pending").gt("expires_at", new Date().toISOString()).select("id");
  if (!ok?.length) { await answer("This request was already decided or ended."); return "already_decided"; }
  await editApprovalMessage(row, row.purpose === "order"
    ? `✅ <b>Approved</b>\n${what}\nPlacing your order now. You'll get a message with the result.`
    : row.purpose === "swap_out" && !["tsd_route", "tsd_route_revision"].includes(String(row.meta["route_kind"] ?? ""))
    ? `✅ <b>Approved</b>\n${what}\nYour open Seeds Swap page sends it now, after one last price check. If you closed that page, nothing is sent.`
      : row.purpose === "dex_swap" || row.purpose === "two_step" || row.purpose === "relay_swap" || row.purpose === "hype_chain" || row.purpose === "wrapped_chain" || row.purpose === "evm_bridge"
      ? `✅ <b>Approved</b>\n${what}\nSwapping now, after one last price check and a test run. You'll get a message when it's done.`
      : row.purpose === "withdrawal"
      ? `✅ <b>Approved</b>\n${what}\nSeeds sends it after your withdrawal wait, if your account has one. You can still cancel on Seeds until then.`
      : `✅ <b>Approved</b>\n${what}\nSending now. You'll get a message when it's on the way.`);
  await answer(row.purpose === "order" ? "Approved. Placing your order now." : "Approved. Sending now.");
  await continueAfter({ ...row, status: "approved" });
  return "approved";
}

/** Why an Approve tap can't be honoured any more (link changed, two-factor, Telegram…), or null. */
async function approveBlocker(row: ApprovalRow): Promise<string | null> {
  if (row.purpose === "withdrawal") {
    const { withdrawalApproveBlocker } = await import("@/lib/withdraw/withdraw.server");
    return withdrawalApproveBlocker(row);
  }
  if (row.purpose === "token_launch") {
    // A launch pays its fee from the pocket's own TXC address (leg "omni:*" is not a coin leg).
    const { loadLink } = await import("@/lib/xchain/send.server");
    const link = await loadLink(row.user_id);
    if (!link || link.id !== row.link_id || !link.hasKey || link.addresses.TXC !== row.from_address) return "Your wallet link changed since this request.";
    return null;
  }
  if (row.purpose === "swap_out" || row.purpose === "dex_swap" || row.purpose === "two_step" || row.purpose === "relay_swap" || row.purpose === "hype_chain" || row.purpose === "wrapped_chain" || row.purpose === "evm_bridge") {
    const { loadLink } = await import("@/lib/xchain/send.server");
    const link = await loadLink(row.user_id);
    if (!link || link.id !== row.link_id || !link.hasKey) return "Your wallet link changed since this request.";
    if (!Object.values(link.addresses).includes(row.from_address)) return "Your wallet link changed since this request.";
    return null;
  }
  const { pocketSender } = await import("./pocket.server");
  const s = await pocketSender(row.user_id, row.leg as LegId, row.purpose === "trade_leg" || row.purpose === "order" ? "trade" : "send");
  if (!s.ok) return s.reason;
  if (s.link.id !== row.link_id || s.address !== row.from_address) return "Your wallet link changed since this request.";
  return null;
}

/** Scheduled sweep: end requests past their time and move their trades along. */
export async function expireDueApprovals() {
  const { data } = await supabaseAdmin
    .from("send_approvals")
    .update({ status: "expired", decided_at: new Date().toISOString() })
    .in("status", ["pending", "approved"])
    .lte("expires_at", new Date().toISOString())
    .select(COLS);
  const rows = (data ?? []).map(norm);
  for (const r of rows) {
    if (r.purpose === "order") {
      // The right words for what the order was (a finished market order keeps its "done" message).
      const { orderApprovalExpired } = await import("@/lib/order-approval/order-approval.server");
      await orderApprovalExpired(r).catch((e) => console.error("[send-approval] order expiry failed", r.id, e));
      continue;
    }
    await editApprovalMessage(r, `⌛ <b>Send request ended</b>\n${describeRow(r)}\nIt wasn't approved in time, so nothing was sent.`);
    await continueAfter(r);
  }
  return { expired: rows.length };
}

/* ------------------------------ Seeds PIN approvals ------------------------------ */

/** The member's own requests waiting for their PIN (shown in the Seeds PIN box). */
/** Plain words for a PIN request with no stored prompt, so a PIN-only member knows what they're approving (QA 7e79124d). */
const PIN_PURPOSE_TEXT: Record<string, string> = {
  trade: "Pay your side of an exchange trade that's still waiting to settle",
  trade_leg: "Pay your side of an exchange trade that's still waiting to settle",
  order: "Place an exchange order",
  withdrawal: "Withdraw coins to an outside address",
  swap_out: "Send coins from your pocket for a swap",
  dex_swap: "Swap coins in a pool",
  evm_bridge: "Bridge USDC between Ethereum and Base",
  two_step: "Two-step swap",
  wrapped_chain: "Swap into TXC, ISK or ZCU",
  relay_swap: "Swap ETH and HYPE",
  hype_chain: "Swap into HYPE",
};

export async function myPinRequests(userId: string) {
  const { data } = await supabaseAdmin.from("send_approvals").select(COLS)
    .eq("user_id", userId).eq("status", "pending").eq("needs_pin", true).is("pin_verified_at", null)
    .gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(5);
  return (data ?? []).map(norm).map((r) => ({
    id: r.id, purpose: r.purpose, amount: r.amount, asset: r.asset, to: r.to_address,
    what: typeof r.meta["prompt"] === "string" ? (r.meta["prompt"] as string) : typeof r.meta["line"] === "string" ? (r.meta["line"] as string) : (PIN_PURPOSE_TEXT[r.purpose] ?? "Send from your pocket"),
    warning: typeof r.meta["prompt_warning"] === "string" ? (r.meta["prompt_warning"] as string) : null,
    needsTap: r.needs_tap, tapped: r.tap_verified_at != null, expiresAt: r.expires_at,
  }));
}

/** Approve or decline one request with the Seeds PIN. Only the owner's signed-in session reaches this. */
export async function decideWithPin(p: { userId: string; approvalId: string; choice: "yes" | "no"; pin: string; pepper: string }) {
  const { data } = await supabaseAdmin.from("send_approvals").select(COLS).eq("id", p.approvalId).maybeSingle();
  const row = data ? norm(data) : null;
  if (!row || row.user_id !== p.userId || !row.needs_pin) throw new Error("This request isn't waiting for your PIN.");
  if (row.status !== "pending" || Date.parse(row.expires_at) <= Date.now()) return { outcome: "ended" as const };
  const noop = async () => undefined;
  if (p.choice === "no") {
    // Declining never needs the PIN: saying no is always safe.
    const { data: done } = await supabaseAdmin.from("send_approvals").update({ status: "declined", decided_at: new Date().toISOString() })
      .eq("id", row.id).eq("status", "pending").select("id");
    if (done?.length) {
      await editApprovalMessage(row, `🛑 <b>Declined on Seeds</b>\n${describeRow(row)}\nNothing was sent.`);
      await continueAfter(row);
    }
    return { outcome: "declined" as const };
  }
  const { checkPin } = await import("@/lib/approval-pin/method.server");
  const check = await checkPin(p.userId, p.pin, p.pepper);
  if (check.result === "locked") return { outcome: "locked" as const, lockedUntil: check.lockedUntil ?? null };
  if (check.result !== "ok") return { outcome: "wrong_pin" as const };
  const at = new Date().toISOString();
  const { data: marked } = await supabaseAdmin.from("send_approvals").update({ pin_verified_at: at })
    .eq("id", row.id).eq("status", "pending").is("pin_verified_at", null).gt("expires_at", at).select(COLS);
  if (!marked?.length) return { outcome: "ended" as const };
  const fresh = norm(marked[0]);
  if (fresh.needs_tap && !fresh.tap_verified_at) {
    await editApprovalMessage(fresh, `🔢 <b>PIN entered on Seeds</b>\n${describeRow(fresh)}\nTap Approve below to finish, or Decline.`, true);
    return { outcome: "waiting_tap" as const };
  }
  const r = await finishApproval(fresh, noop);
  return { outcome: r === "approved" ? ("approved" as const) : ("ended" as const) };
}

/**
 * QA-0049: the member calls off their own swap that is still waiting for a tap (or for the
 * Swap page to send it), so its coins stop being held. Only unsent swap_out rows they own.
 */
export async function cancelOwnSwapApproval(userId: string, id: string): Promise<boolean> {
  const { data } = await supabaseAdmin.from("send_approvals")
    .update({ status: "cancelled", decided_at: new Date().toISOString(), error: "Called off by the member" })
    .eq("id", id).eq("user_id", userId).eq("purpose", "swap_out").in("status", ["pending", "approved"]).is("txid", null)
    .select(COLS);
  for (const r of data ?? []) await editApprovalMessage(norm(r), "❌ <b>Swap called off</b>\nYou called this swap off on Seeds. Nothing was sent.");
  return (data ?? []).length > 0;
}
