import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/admin-guard";
import { delivererOf, legAmount, legRole, type TradeShape } from "@/lib/leg-roles";
import { getLeg, type LegId } from "@/lib/chains";
import { matchingSendEvidence } from "@/lib/settle/send-evidence";

export const getAdminIssues = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const cutoff = new Date(Date.now() - 30 * 60_000).toISOString();
    const { data: trades, error, count } = await supabaseAdmin.from("trades")
      .select("id,pair,side,amount,price,status,maker_id,taker_id,created_at,settle_started_at", { count: "exact" })
      .or(`status.eq.disputed,and(status.in.(matched,both_funded),settle_started_at.lt.${cutoff})`)
      .order("created_at", { ascending: true }).limit(100);
    if (error) throw new Error("Couldn't load the issues. Try again.");
    const ids = (trades ?? []).map((t) => t.id);
    if (!ids.length) return { total: 0, rows: [] };
    const members = [...new Set((trades ?? []).flatMap((t) => [t.maker_id, t.taker_id]).filter((id): id is string => !!id))];
    const [esc, approvals, events, profiles] = await Promise.all([
      supabaseAdmin.from("escrows").select("id,trade_id,leg,status,release_txid,confirmed_at,sent_network,sent_at,confirmations,sent_raw,expected_amount").in("trade_id", ids),
      supabaseAdmin.from("send_approvals").select("ref_id,leg,user_id,status,txid,error,amount,from_address,to_address").eq("purpose", "trade_leg").in("ref_id", ids).order("created_at", { ascending: false }),
      supabaseAdmin.from("trade_events").select("trade_id,event,detail,created_at,actor_id").in("trade_id", ids).order("created_at", { ascending: false }).limit(2000),
      supabaseAdmin.from("profiles").select("id,display_name,telegram_chat_id,telegram_verified_at").in("id", members),
    ]);
    if (esc.error || approvals.error || events.error || profiles.error) throw new Error("Couldn't read all payment records. Try again.");
    const { memberContact } = await import("@/lib/admin-member-message.server");
    const contacts = new Map(await Promise.all(members.map(async (id) => {
      return [id, await memberContact(id)] as const;
    })));
    const person = (id: string | null) => {
      const p = profiles.data?.find((r) => r.id === id);
      const contact = id ? contacts.get(id) : null;
      return { id, name: p?.display_name || (id ? id.slice(0, 8) : "Unknown member"), email: contact?.email ?? null, telegram: contact?.telegram ?? false };
    };
    const { caseFor, recordAutoCause } = await import("@/lib/trade-issues/finish.server");
    const files = new Map(await Promise.all(ids.map(async (id) => {
      const c = await caseFor(id);
      if (c) await recordAutoCause(id, c.file.cause).catch(() => {});
      return [id, c?.file ?? null] as const;
    })));
    const { data: causes } = await supabaseAdmin.from("trade_issue_causes").select("trade_id, cause, lesson").in("trade_id", ids);
    const { replacedSides } = await import("@/lib/trade-issues/replace-dead.server");
    const { replaceableLeg } = await import("@/lib/trade-issues/replace-dead");
    const { unpayableSide } = await import("@/lib/trade-issues/close-unpayable");
    const replaced = await replacedSides(ids);
    return { total: count ?? ids.length, rows: (trades ?? []).map((t) => {
      // The one side with a sent, unconfirmed TXC/ISK payment while the other side is confirmed; the server re-proves everything.
      const mine = (esc.data ?? []).filter((e) => e.trade_id === t.id && !replaced.has(e.id));
      const deadLeg = t.status === "disputed" ? replaceableLeg(mine.map((e) => ({ id: e.id, leg: e.leg, releaseTxid: e.release_txid, hasRaw: !!e.sent_raw, network: e.sent_network, confirmed: !!e.confirmed_at }))) : null;
      // An owed amount below the network's floor can never be paid again, so that trade is closed instead of replaced.
      const unpayable = unpayableSide(deadLeg, mine.find((e) => e.id === deadLeg?.id)?.expected_amount);
      const shape = { ...t, amount: Number(t.amount), price: Number(t.price) } as TradeShape;
      const history = (events.data ?? []).filter((e) => e.trade_id === t.id);
      const problem = history.find((e) => /stuck|failed|unsure|vanished/.test(e.event));
      const detail = problem?.detail as Record<string, unknown> | null;
      const reason = typeof detail?.["error"] === "string" ? detail["error"] : detail?.["why"] === "nothing_sent"
        ? "Seeds stopped before saving the payment result. Check the approval transaction below; coins may already have arrived."
        : "Settlement is taking too long and needs a payment check.";
      return {
        id: t.id, pair: t.pair ?? "", status: t.status, createdAt: t.created_at, reason,
        canReplaceDead: !!deadLeg && !unpayable,
        canCloseUnpayable: !!deadLeg && unpayable,
        caseFile: files.get(t.id) ?? null,
        confirmedCause: causes?.find((c) => c.trade_id === t.id)?.cause ?? null,
        maker: person(t.maker_id), taker: person(t.taker_id),
        legs: (esc.data ?? []).filter((e) => e.trade_id === t.id).map((e) => {
          const leg = e.leg as LegId;
          const amount = legAmount(shape, legRole(t.pair, leg));
          const payer = delivererOf(shape, legRole(t.pair, leg));
          const a = approvals.data?.find((r) => r.ref_id === t.id && r.leg === leg && matchingSendEvidence({
            status: r.status, txid: r.txid, userId: r.user_id, amount: Number(r.amount), from: r.from_address, to: r.to_address,
          }, { payer, amount }));
          const latest = approvals.data?.find((r) => r.ref_id === t.id && r.leg === leg);
          // An archived dead payment is history, not evidence that this side may have been paid.
          const archivedTxid = replaced.get(e.id) ?? null;
          const txid = e.release_txid ?? (archivedTxid && a?.txid === archivedTxid ? null : a?.txid) ?? null;
          return { leg, symbol: getLeg(leg).symbol, amount, payer: person(payer), txid, network: e.sent_network, archivedTxid,
            confirmedAt: e.confirmed_at, confirmations: e.confirmations, evidenceOnly: !!txid && !e.release_txid,
            approvalError: !txid ? latest?.error ?? null : null };
        }),
        notes: history.filter((e) => e.event === "admin_issue_note").map((e) => ({
          at: e.created_at, body: String((e.detail as Record<string, unknown> | null)?.["body"] ?? ""),
        })),
      };
    }) };
  });

export const addAdminIssueNote = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ tradeId: z.string().uuid(), body: z.string().trim().min(1).max(2000) }).parse(input))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: trade, error: readError } = await supabaseAdmin.from("trades").select("id").eq("id", data.tradeId).maybeSingle();
    if (readError || !trade) throw new Error("Trade not found.");
    const { error } = await supabaseAdmin.from("trade_events").insert({ trade_id: data.tradeId, actor_id: context.userId, event: "admin_issue_note", detail: { body: data.body } });
    if (error) throw new Error("Couldn't save the review note.");
    return { ok: true };
  });

/** Read only: never resumes, re-signs, clears approval errors or moves coins. */
export const checkAdminIssuePayments = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ tradeId: z.string().uuid() }).parse(input))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: t, error } = await supabaseAdmin.from("trades").select("id,status,pair,side,amount,price,maker_id,taker_id").eq("id", data.tradeId).maybeSingle();
    if (error || !t) throw new Error("Couldn't read this trade.");
    const shape = { ...t, amount: Number(t.amount), price: Number(t.price) } as TradeShape;
    const [esc, approvals] = await Promise.all([
      supabaseAdmin.from("escrows").select("id,leg,release_txid,sent_network,sent_at,confirmed_at").eq("trade_id", t.id),
      supabaseAdmin.from("send_approvals").select("leg,user_id,status,txid,amount,from_address,to_address").eq("purpose", "trade_leg").eq("ref_id", t.id),
    ]);
    if (esc.error || approvals.error) throw new Error("Couldn't read the payment references.");
    const { checkSentLeg } = await import("@/lib/settle/confirm.server");
    return Promise.all((esc.data ?? []).map(async (e) => {
      const leg = e.leg as LegId;
      const payer = delivererOf(shape, legRole(t.pair, leg));
      const amount = legAmount(shape, legRole(t.pair, leg));
      const a = approvals.data?.find((r) => r.leg === leg && matchingSendEvidence({ status: r.status, txid: r.txid, userId: r.user_id, amount: Number(r.amount), from: r.from_address, to: r.to_address }, { payer, amount }));
      const txid = e.release_txid ?? a?.txid;
      if (!txid) return { leg, found: null, confirmations: null, rejected: false, recorded: false };
      const result = await checkSentLeg(leg, txid, e.sent_network ?? getLeg(leg).evmChains?.[0] ?? null, e.sent_at ? Date.now() - Date.parse(e.sent_at) : 0);
      // A recorded send the network confirms deeply enough is written down like the watcher does
      // (held trades are skipped by the watcher, so it would otherwise read "still clearing" forever).
      if (e.release_txid && !e.confirmed_at && result.found === true && !result.rejected) {
        const { sentLegState, confirmationsNeeded } = await import("@/lib/settle/confirm-rules");
        const network = e.sent_network ?? getLeg(leg).evmChains?.[0] ?? null;
        const patch: { confirmations?: number; status: "released"; funded_amount: number; confirmed_at?: string } = { status: "released", funded_amount: amount };
        if (result.confirmations != null) patch.confirmations = result.confirmations;
        if (sentLegState(result, confirmationsNeeded(network)) === "confirmed") patch.confirmed_at = new Date().toISOString();
        await supabaseAdmin.from("escrows").update(patch).eq("id", e.id).is("confirmed_at", null).eq("release_txid", e.release_txid);
      }
      return { leg, found: result.found, confirmations: result.confirmations, rejected: result.rejected, recorded: true };
    }));
  });
export const askToFinishIssue = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ tradeId: z.string().uuid() }).parse(input))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const { askToFinish } = await import("@/lib/trade-issues/finish.server");
    return askToFinish(context.userId, data.tradeId);
  });

export const callOffIssue = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ tradeId: z.string().uuid() }).parse(input))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const { callOff } = await import("@/lib/trade-issues/finish.server");
    return callOff(context.userId, data.tradeId);
  });

const CAUSE_IDS = ["pocket_busy", "approval_ended", "fee_short", "not_enough_coins", "payment_unconfirmed", "payment_vanished", "coins_promised", "worker_cut_off", "network_error", "setup_missing", "below_network_minimum", "other"] as const;

export const setIssueCause = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ tradeId: z.string().uuid(), cause: z.enum(CAUSE_IDS), lesson: z.string().trim().max(1000).optional() }).parse(input))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { caseFor } = await import("@/lib/trade-issues/finish.server");
    const c = await caseFor(data.tradeId);
    if (!c) throw new Error("Trade not found.");
    const { error } = await supabaseAdmin.from("trade_issue_causes").upsert({
      trade_id: data.tradeId, auto_cause: c.file.cause, cause: data.cause, lesson: data.lesson || null,
      confirmed_by: context.userId, confirmed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }, { onConflict: "trade_id" });
    if (error) throw new Error("Couldn't save the cause.");
    await supabaseAdmin.from("trade_events").insert({ trade_id: data.tradeId, actor_id: context.userId, event: "admin_issue_note", detail: { body: `Cause set: ${data.cause}${data.lesson ? ` — ${data.lesson}` : ""}` } });
    return { ok: true };
  });

/** Every trade that went wrong in the last 90 days, grouped by cause and week. */
export const getTradeLessons = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
    const { data: bad, error } = await supabaseAdmin.from("trade_events").select("trade_id")
      .gte("created_at", since)
      .or("event.like.%_failed%,event.like.%stuck%,event.like.%unsure%,event.eq.payment_vanished,event.eq.cancelled_preflight")
      .limit(5000);
    if (error) throw new Error("Couldn't load the lessons.");
    const ids = [...new Set((bad ?? []).map((e) => e.trade_id))];
    if (!ids.length) return { total: 0, causes: [] };
    const { data: saved } = await supabaseAdmin.from("trade_issue_causes").select("trade_id, auto_cause, cause, lesson").in("trade_id", ids);
    const { caseFor } = await import("@/lib/trade-issues/finish.server");
    const { CAUSES } = await import("@/lib/trade-issues/diagnose");
    const rows = await Promise.all(ids.slice(0, 300).map(async (id) => {
      const s = saved?.find((r) => r.trade_id === id);
      const c = await caseFor(id);
      if (!c) return null;
      const { data: first } = await supabaseAdmin.from("trades").select("created_at").eq("id", id).maybeSingle();
      return { id, pair: c.trade.pair ?? "", status: c.trade.status, at: first?.created_at ?? "", cause: (s?.cause ?? s?.auto_cause ?? c.file.cause) as keyof typeof CAUSES, confirmed: !!s?.cause, lesson: s?.lesson ?? null, summary: c.file.summary };
    }));
    const list = rows.filter((r): r is NonNullable<typeof r> => !!r);
    const by = new Map<string, typeof list>();
    for (const r of list) by.set(r.cause, [...(by.get(r.cause) ?? []), r]);
    const causes = [...by.entries()].map(([id, trades]) => ({
      id, label: CAUSES[id as keyof typeof CAUSES]?.label ?? id, explain: CAUSES[id as keyof typeof CAUSES]?.explain ?? "", appFix: CAUSES[id as keyof typeof CAUSES]?.appFix ?? "",
      count: trades.length, open: trades.filter((t) => t.status === "disputed").length,
      trades: trades.sort((a, b) => b.at.localeCompare(a.at)),
    })).sort((a, b) => b.count - a.count);
    return { total: list.length, causes };
  });

/** Signed TXC/ISK/LTC payments that have held their coins for over 30 minutes (audit SI1/SI3). Read only. */
export const getHeldSignedPayments = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { heldSignedPayments } = await import("@/lib/utxo/signed-inputs.server");
    return heldSignedPayments();
  });

/** Audit SI3: one admin with a fresh code may release coins held by a payment Seeds' node refuses for good. Never broadcasts. */
export const releaseRefusedPayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ chain: z.enum(["txc", "isk"]), txid: z.string().regex(/^[a-f0-9]{64}$/) }).parse(i))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { freshTwoFactor } = await import("@/lib/two-factor");
    const { P2P_EMERGENCY_CODE_MAX_AGE_SEC } = await import("@/lib/p2p-emergency");
    if (!freshTwoFactor(context.claims as never, Math.floor(Date.now() / 1000), P2P_EMERGENCY_CODE_MAX_AGE_SEC)) {
      throw new Error("Enter a new 6-digit code from your authenticator app to release held coins.");
    }
    const { releaseRefusedSignedPayment } = await import("@/lib/utxo/signed-inputs.server");
    return releaseRefusedSignedPayment(data.chain, data.txid, context.userId);
  });

/** Audit SI1 follow-up: archive a payment the signed-coin record proved dead, so the owing member can approve a fresh one. Never sends. */
export const replaceDeadIssuePayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ tradeId: z.string().uuid(), conflictTxid: z.string().trim().toLowerCase().regex(/^[a-f0-9]{64}$/, "Enter the 64-character transaction id.") }).parse(i))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { freshTwoFactor } = await import("@/lib/two-factor");
    const { P2P_EMERGENCY_CODE_MAX_AGE_SEC } = await import("@/lib/p2p-emergency");
    if (!freshTwoFactor(context.claims as never, Math.floor(Date.now() / 1000), P2P_EMERGENCY_CODE_MAX_AGE_SEC)) {
      throw new Error("Enter a new 6-digit code from your authenticator app to replace a dead payment.");
    }
    const { replaceDeadPayment } = await import("@/lib/trade-issues/replace-dead.server");
    return replaceDeadPayment(context.userId, data.tradeId, data.conflictTxid);
  });

/** Audit DN1 follow-up (report 16): close a held trade whose owed TXC/ISK amount is below the network's floor. Never sends. */
export const closeUnpayableIssueTrade = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({
    tradeId: z.string().uuid(),
    conflictTxid: z.string().trim().toLowerCase().regex(/^[a-f0-9]{64}$/, "Enter the 64-character transaction id."),
    ownerApproval: z.string().trim().min(10, "Record who approved closing this trade, and when.").max(500),
  }).parse(i))
  .handler(async ({ data, context }) => {
    await requireAdmin(context);
    const { freshTwoFactor } = await import("@/lib/two-factor");
    const { P2P_EMERGENCY_CODE_MAX_AGE_SEC } = await import("@/lib/p2p-emergency");
    if (!freshTwoFactor(context.claims as never, Math.floor(Date.now() / 1000), P2P_EMERGENCY_CODE_MAX_AGE_SEC)) {
      throw new Error("Enter a new 6-digit code from your authenticator app to close an unpayable trade.");
    }
    const { closeUnpayableTrade } = await import("@/lib/trade-issues/close-unpayable.server");
    return closeUnpayableTrade(context.userId, data.tradeId, data.conflictTxid, data.ownerApproval);
  });
