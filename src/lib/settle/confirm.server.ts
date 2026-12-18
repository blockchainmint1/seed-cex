/**
 * Every-minute settlement watcher (security audit #3, A1).
 *
 * After autosettle sends the taker's side, this job:
 *  - reads that payment on its network and records its depth;
 *  - sends the maker's side only once the taker's is confirmed deep enough;
 *  - marks the trade settled only when both sides are confirmed;
 *  - if a payment vanished or the network rejected it: dispute + freeze that payer's trading;
 *  - if a side can't be confirmed for hours (e.g. our servers can't read it): dispute, no blame.
 * Rules live in confirm-rules.ts (tested). Sends still go through the pocket-send guards
 * (single claim per leg, approvals reserved when the trade started).
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { getLeg, isOmniLeg, type ChainId, type LegId } from "@/lib/chains";
import { delivererOf, legAmount, legRole, type TradeShape } from "@/lib/leg-roles";
import { confirmationsNeeded, lookupVerdict, secondSendFailure, nextSettleStep, resendDue, resendOutcome, sentLegState, txIndexCacheMs, type SentLegCheck, type SentLegState } from "./confirm-rules";

/**
 * Lookup safety switch: "no such transaction" from a TXC/ISK node only means "gone" when the
 * node keeps a full transaction index. Checked live Nov 20 2026 (both synced); re-checked here
 * so a node rebuilt without it can never freeze an honest member. Finished values only.
 */
const txIndexSeen = new Map<string, { ok: boolean; at: number; failed: boolean }>();
export async function txIndexOn(chain: "txc" | "isk"): Promise<boolean> {
  const hit = txIndexSeen.get(chain);
  if (hit && Date.now() - hit.at < txIndexCacheMs(hit.failed)) return hit.ok;
  const { rpc } = await import("@/lib/rpc.server");
  let ok = false;
  let failed = false;
  try {
    const info = await rpc<{ txindex?: { synced?: boolean } }>(chain, "getindexinfo", []);
    ok = info?.txindex?.synced === true;
  } catch {
    ok = false;
    failed = true;
  }
  txIndexSeen.set(chain, { ok, at: Date.now(), failed });
  return ok;
}

/** A trade locked for settlement with nothing sent after this long goes to an admin. */
const NOTHING_SENT_AFTER_MS = 30 * 60_000;

function networkOf(leg: LegId, recorded: string | null): string | null {
  const def = getLeg(leg);
  if (isOmniLeg(leg)) return "txc";
  if (def.kind === "utxo" || def.kind === "btc") return def.chain as string;
  return recorded ?? null;
}

/** Read one sent side on its network. Never throws. */
export async function checkSentLeg(leg: LegId, txid: string, network: string | null, ageMs: number): Promise<SentLegCheck> {
  const def = getLeg(leg);
  try {
    if (isOmniLeg(leg)) {
      const { fetchOmniTx } = await import("@/lib/omni.server");
      const t = await fetchOmniTx(txid);
      // Omni judges validity once the carrier transaction is in a block.
      return { kind: "omni", found: t.found, confirmations: t.confirmations, rejected: (t.confirmations ?? 0) >= 1 && t.valid === false, ageMs };
    }
    if (def.kind === "btc") {
      const { fetchBtcTransaction } = await import("@/lib/btc/io.server");
      const tx = await fetchBtcTransaction(txid);
      // Missing or unreachable Bitcoin lookups stay unknown; never blame on one indexer.
      return { kind: "utxo", found: tx ? true : null, confirmations: tx?.confirmations ?? null, rejected: false, ageMs };
    }
    if (def.kind === "utxo") {
      if (def.chain === "ltc") {
        const { confirmationsFor } = await import("@/lib/utxo/io.server");
        const c = await confirmationsFor("ltc", txid);
        return { kind: "utxo", found: c === null ? null : true, confirmations: c, rejected: false, ageMs };
      }
      const { rpc } = await import("@/lib/rpc.server");
      try {
        const tx = await rpc<{ confirmations?: number }>(def.chain as "txc" | "isk", "getrawtransaction", [txid, true]);
        return { kind: "utxo", found: true, confirmations: tx.confirmations ?? 0, rejected: false, ageMs };
      } catch (e) {
        const notFound = (e as { code?: number }).code === -5 && (await txIndexOn(def.chain as "txc" | "isk"));
        return { kind: "utxo", found: notFound ? false : null, confirmations: null, rejected: false, ageMs };
      }
    }
    if (!network) return { kind: "evm", found: null, confirmations: null, rejected: false, ageMs };
    const { evmTxLookupEach } = await import("@/lib/evm.server");
    const r = await evmTxLookupEach(network as ChainId, txid);
    // "Not found" needs two independent servers (a single lagging one never freezes anyone).
    return { kind: "evm", found: lookupVerdict(r.answers), confirmations: r.confirmations, rejected: r.success === false, ageMs };
  } catch (e) {
    console.error("[settle-watch] check failed", leg, e instanceof Error ? e.message : e);
    return { kind: def.kind === "evm" ? "evm" : def.kind === "omni" ? "omni" : "utxo", found: null, confirmations: null, rejected: false, ageMs };
  }
}

/** Stop a member's exchange trading after a payment of theirs vanished. Their open orders are cancelled. */
export async function freezeTrader(userId: string, tradeId: string, reason: string) {
  await supabaseAdmin.from("profiles")
    .update({ trading_frozen_at: new Date().toISOString(), trading_frozen_reason: reason.slice(0, 500), trading_frozen_trade: tradeId })
    .eq("id", userId).is("trading_frozen_at", null);
  await supabaseAdmin.from("orders").update({ status: "cancelled" }).eq("user_id", userId).in("status", ["open", "partial"]);
}

/** Why this member can't place exchange orders (null = they can). */
export async function tradingFrozenReason(userId: string): Promise<string | null> {
  const { data } = await supabaseAdmin.from("profiles").select("trading_frozen_at").eq("id", userId).maybeSingle();
  return data?.trading_frozen_at
    ? "Trading is paused on your account while the team reviews a trade payment that didn't arrive. Contact support from the Help page."
    : null;
}

type TradeStatus = "matched" | "both_funded";
export type TradeRow = TradeShape & { id: string; status: TradeStatus; settle_started_at: string; maker_order_id: string | null; taker_order_id: string | null };

async function hold(t: TradeRow, event: string, detail: Record<string, string | number | boolean | null>, text: string) {
  const { data: moved } = await supabaseAdmin.from("trades").update({ status: "disputed" }).eq("id", t.id).eq("status", t.status).select("id");
  if (!moved?.length) return false;
  await supabaseAdmin.from("trade_events").insert({ trade_id: t.id, actor_id: null, event, detail });
  const { voidReservedApprovals } = await import("@/lib/pocket-send/approvals.server");
  await voidReservedApprovals(t.id, `Trade on hold: ${text}`);
  const { alertTradeHeld } = await import("@/lib/alerts.server");
  await alertTradeHeld({ userIds: [t.maker_id, t.taker_id], pair: t.pair ?? t.id, text });
  return true;
}

export async function advanceOne(t: TradeRow): Promise<string> {
  const { data: rows } = await supabaseAdmin
    .from("escrows")
    .select("id, leg, release_txid, sent_at, sent_network, confirmed_at, updated_at, sent_raw, sent_from, sent_nonce, rebroadcast_at, claimed_at")
    .eq("trade_id", t.id);
  const legs = (rows ?? []).map((r) => ({
    ...r,
    leg: r.leg as LegId,
    payer: delivererOf(t, legRole(t.pair, r.leg as LegId)),
    sent: !!r.release_txid,
  }));
  // Same order as autosettle: the taker pays first.
  legs.sort((a, b) => Number(b.payer === t.taker_id) - Number(a.payer === t.taker_id));

  if (!legs.some((l) => l.sent)) {
    if (await restartStalledStart(t)) return "restarted";
    if (Date.now() - Date.parse(t.settle_started_at) > NOTHING_SENT_AFTER_MS) {
      await hold(t, "settlement_stuck", { why: "nothing_sent" }, "settlement started but no payment went out. The team will check it.");
      return "stuck";
    }
    return "starting";
  }

  const view: Array<{ leg: string; sent: boolean; state: SentLegState | null; ageMs?: number }> = [];
  for (const l of legs) {
    if (!l.sent) { view.push({ leg: l.leg, sent: false, state: null }); continue; }
    if (l.confirmed_at) { view.push({ leg: l.leg, sent: true, state: "confirmed" }); continue; }
    let network = networkOf(l.leg, l.sent_network);
    if (!network) {
      const { pocketLegChain } = await import("@/lib/pocket-send/trade.server");
      network = (await pocketLegChain(t.id, l.leg)) ?? getLeg(l.leg).evmChains?.[0] ?? null;
    }
    const ageMs = Date.now() - Date.parse(l.rebroadcast_at ?? l.sent_at ?? l.updated_at);
    const check = await checkSentLeg(l.leg, l.release_txid as string, network, ageMs);
    check.canResend = Boolean(l.sent_raw) && !l.rebroadcast_at;
    // A saved Bitcoin payment may have been cut off before submission. Replaying only
    // those bytes is safe even when lookup is unknown; never make a fresh signature.
    if (l.leg === "btc" && check.found === null && check.canResend && ageMs > 20 * 60_000) {
      const recovered = await resendLeg(t, l, "btc");
      view.push({ leg: l.leg, sent: true, state: recovered, ageMs });
      continue;
    }
    if (check.found === false && check.kind === "evm" && network && l.sent_from && l.sent_nonce != null) {
      // Before calling it replaced: the server that reports the nonce must not hold our receipt
      // (if it does, the nonce moved because of our own send — keep waiting, blame nobody).
      const { confirmedNonceWithReceipt } = await import("@/lib/evm.server");
      const n = await confirmedNonceWithReceipt(network as ChainId, l.sent_from, l.release_txid as string);
      if (n?.receipt) check.found = null;
      else if (n && n.nonce > Number(l.sent_nonce)) {
        // QA-0115: another Seeds escrow may have consumed this nonce. That is our
        // payment collision to review, never evidence that the member cheated.
        const { data: own, error: ownError } = await supabaseAdmin.from("escrows").select("id")
          .eq("sent_network", network).eq("sent_from", l.sent_from).eq("sent_nonce", l.sent_nonce)
          .neq("id", l.id).not("confirmed_at", "is", null).limit(1);
        if (ownError) check.found = null;
        else if (own?.length) check.seedsReplacement = true;
        else check.replaced = true;
      }
    }
    let state = sentLegState(check, confirmationsNeeded(network));
    if (state === "resend") state = await resendLeg(t, l, network);
    const patch: { confirmations?: number; confirmed_at?: string; status?: "released"; funded_amount?: number } = {};
    if (check.found === true && !check.rejected) {
      patch.status = "released";
      patch.funded_amount = legAmount(t, legRole(t.pair, l.leg));
    }
    if (check.confirmations != null) patch.confirmations = check.confirmations;
    if (state === "confirmed") patch.confirmed_at = new Date().toISOString();
    if (Object.keys(patch).length) await supabaseAdmin.from("escrows").update(patch).eq("id", l.id);
    view.push({ leg: l.leg, sent: true, state, ageMs });
  }

  const step = nextSettleStep(view);
  if (step.action === "review") {
    const l = legs.find((x) => x.leg === step.leg)!;
    await hold(t, "payment_needs_review", { leg: l.leg, txid: l.release_txid, payer: l.payer },
      `the ${getLeg(l.leg).symbol} payment needs a team review. The payer is not being blamed; no further send will be attempted automatically.`);
    return "review";
  }
  if (step.action === "dispute") {
    const l = legs.find((x) => x.leg === step.leg)!;
    const sym = getLeg(l.leg).symbol;
    const held = await hold(t, "payment_vanished", { leg: l.leg, txid: l.release_txid, payer: l.payer },
      `the ${sym} payment didn't arrive on its network (it was replaced, dropped or rejected). The team will review it.`);
    if (held && l.payer) await freezeTrader(l.payer, t.id, `The ${sym} payment for trade ${t.id} vanished or was rejected.`);
    return "vanished";
  }
  if (step.action === "stuck") {
    await hold(t, "settlement_stuck", { leg: step.leg }, `the ${getLeg(step.leg as LegId).symbol} payment hasn't confirmed for hours. The team will check it.`);
    return "stuck";
  }
  if (step.action === "send_second") {
    const second = legs.find((l) => !l.sent)!;
    try {
      const { settleOne } = await import("@/lib/autosettle.server");
      await settleOne(second.payer as string, t.id, second.leg);
      return "sent_second";
    } catch (e) {
      const { data: saved, error: readError } = await supabaseAdmin.from("escrows").select("release_txid").eq("id", second.id).maybeSingle();
      // A saved signature may already be on chain, even if the sender's request was cut off.
      if (readError || saved?.release_txid) return "waiting";
      const message = e instanceof Error ? e.message : "Settlement failed";
      const firstConfirmed = legs.find((l) => l.sent)?.confirmed_at;
      // A team "Ask to finish" restarts the retry window from when the member approved.
      const { data: resumed } = await supabaseAdmin.from("trade_events").select("created_at").eq("trade_id", t.id).eq("event", "finish_resumed").order("created_at", { ascending: false }).limit(1).maybeSingle();
      const from = Math.max(firstConfirmed ? Date.parse(firstConfirmed) : 0, resumed ? Date.parse(resumed.created_at) : 0);
      const since = from ? Date.now() - from : 0;
      if (secondSendFailure(message, since) === "retry") {
        await supabaseAdmin.from("trade_events").insert({ trade_id: t.id, event: "second_send_retry", detail: { leg: second.leg, error: message } });
        return "waiting";
      }
      await hold(t, `${second.leg}_autosettle_failed_disputed`, { leg: second.leg, error: message },
        `the ${getLeg(second.leg).symbol} side couldn't be sent after the other side was paid (${message}). The team will sort it out.`);
      return "second_failed";
    }
  }
  if (step.action === "settled") {
    const { refreshTradeStatus } = await import("@/lib/settlement.server");
    await refreshTradeStatus(t.id);
    return "settled";
  }
  return "waiting";
}

/**
 * QA-0020: the worker stopped before saving any signature. Fence abandoned leg claims
 * before releasing the trade claim; reserved approvals are reused, never revived.
 */
async function restartStalledStart(t: TradeRow): Promise<boolean> {
  const { stalledStartRestartDue } = await import("./confirm-rules");
  const [txResult, restartResult] = await Promise.all([
    supabaseAdmin.from("send_approvals").select("id", { count: "exact", head: true })
      .eq("purpose", "trade_leg").eq("ref_id", t.id).not("txid", "is", null),
    supabaseAdmin.from("trade_events").select("id", { count: "exact", head: true })
      .eq("trade_id", t.id).eq("event", "settle_restarted"),
  ]);
  if (txResult.error || restartResult.error || txResult.count == null || restartResult.count == null) return false;
  const due = stalledStartRestartDue({
    startedAtMs: Date.parse(t.settle_started_at), anyTxid: txResult.count > 0, restartsBefore: restartResult.count,
  }, Date.now());
  if (!due) return false;
  const { fenceUnsignedTrade } = await import("./unsigned-restart.server");
  if (!(await fenceUnsignedTrade(t.id))) return false;
  const { data: released } = await supabaseAdmin.from("trades").update({ settle_started_at: null })
    .eq("id", t.id).eq("status", "matched").eq("settle_started_at", t.settle_started_at).select("id");
  if (!released?.length) return false;
  await supabaseAdmin.from("trade_events").insert({
    trade_id: t.id, actor_id: null, event: "settle_restarted",
    detail: { stalledMs: Date.now() - Date.parse(t.settle_started_at) },
  });
  try {
    const { autoSettleTrades } = await import("@/lib/autosettle.server");
    await autoSettleTrades([t.id]);
  } catch (e) {
    console.error("[settle-restart]", t.id, e instanceof Error ? e.message : e);
  }
  return true;
}

/** Resend the exact signed send once. Returns what the leg now counts as. */
async function resendLeg(
  t: TradeRow, l: { id: string; leg: LegId; release_txid: string | null; sent_raw: string | null }, network: string | null,
): Promise<"waiting" | "vanished" | "review"> {
  const raw = l.sent_raw as string;
  // A resend with no clear answer is retried every few minutes, not every run.
  const { data: last } = await supabaseAdmin.from("trade_events").select("created_at")
    .eq("trade_id", t.id).eq("event", "payment_resent").eq("detail->>leg", l.leg)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!resendDue(last?.created_at ? Date.parse(last.created_at) : null, Date.now())) return "waiting";
  let error: string | null = null;
  try {
    const def = getLeg(l.leg);
    if (isOmniLeg(l.leg)) {
      const { rpc } = await import("@/lib/rpc.server");
      const id = await rpc<string>("txc", "sendrawtransaction", [raw]);
      const { recordSeedsBroadcast } = await import("@/lib/utxo/seeds-made.server");
      await recordSeedsBroadcast("txc", id);
    } else if (def.kind === "btc") {
      const { broadcastBtcTx } = await import("@/lib/btc/io.server");
      await broadcastBtcTx(raw);
    } else if (def.kind === "utxo") {
      const { broadcastFor } = await import("@/lib/utxo/io.server");
      await broadcastFor(def.chain as never, raw);
    } else {
      const { sendRawTransaction } = await import("@/lib/evm.server");
      await sendRawTransaction(network as ChainId, raw);
    }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  let outcome = resendOutcome(error);
  if (l.leg === "btc" && outcome === "spent_elsewhere" && l.release_txid) {
    const { fetchBtcTransaction } = await import("@/lib/btc/io.server");
    // A node can reject an already mined payment as missing inputs. Unknown is
    // never proof of a member double-spend; keep the signed evidence for review.
    outcome = await fetchBtcTransaction(l.release_txid) ? "accepted" : "retry";
  }
  // EVM "nonce too low" is also the answer when our own send was just mined: look again on
  // every server before calling it spent elsewhere.
  if (outcome === "spent_elsewhere" && getLeg(l.leg).kind === "evm" && network && l.release_txid) {
    const { evmTxLookupEach } = await import("@/lib/evm.server");
    const again = await evmTxLookupEach(network as ChainId, l.release_txid);
    const verdict = lookupVerdict(again.answers);
    if (verdict === true) outcome = "accepted";
    else if (verdict === null) outcome = "retry";
  }
  await supabaseAdmin.from("trade_events").insert({
    trade_id: t.id, actor_id: null, event: "payment_resent",
    detail: { leg: l.leg, txid: l.release_txid, outcome, error: error?.slice(0, 300) ?? null },
  });
  if (outcome === "accepted") {
    await supabaseAdmin.from("escrows").update({ rebroadcast_at: new Date().toISOString() }).eq("id", l.id).is("rebroadcast_at", null);
    return "waiting";
  }
  if (outcome === "policy_rejected") return "review";
  return outcome === "spent_elsewhere" ? "vanished" : "waiting";
}

/** One pass over every trade whose settlement has started and isn't finished. */
export async function advanceSettlingTrades(limit = 50) {
  const { data } = await supabaseAdmin
    .from("trades")
    .select("id, pair, side, amount, price, maker_id, taker_id, maker_order_id, taker_order_id, status, settle_started_at")
    .not("settle_started_at", "is", null)
    .in("status", ["matched", "both_funded"])
    .order("settle_started_at", { ascending: true })
    .limit(limit);
  const out: Record<string, number> = {};
  for (const t of (data ?? []) as unknown as TradeRow[]) {
    try {
      const r = await advanceOne(t);
      out[r] = (out[r] ?? 0) + 1;
    } catch (e) {
      console.error("[settle-watch]", t.id, e instanceof Error ? e.message : e);
      out.error = (out.error ?? 0) + 1;
    }
  }
  return { trades: data?.length ?? 0, ...out };
}

/**
 * One pass over matched trades whose payout never started (audit O6). autoSettleTrade is safe
 * to run again: a trade that is no longer "matched" is skipped, a fill that already has its
 * approval reuses it, and only one worker can set settle_started_at.
 */
export async function resumeUnstartedTrades(limit = 20) {
  const { UNSTARTED_RETRY_AFTER_MS, unstartedTradeDue } = await import("./confirm-rules");
  const now = Date.now();
  const cutoff = new Date(now - UNSTARTED_RETRY_AFTER_MS).toISOString();
  const { data, error } = await supabaseAdmin
    .from("trades")
    .select("id, status, created_at, settle_started_at, settle_retry_at")
    .eq("status", "matched")
    .is("settle_started_at", null)
    .lt("created_at", cutoff)
    .order("settle_retry_at", { ascending: true, nullsFirst: true })
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) return { error: error.message };
  let started = 0;
  let skipped = 0;
  for (const t of data ?? []) {
    const due = unstartedTradeDue({
      status: t.status,
      settleStartedAtMs: t.settle_started_at ? Date.parse(t.settle_started_at) : null,
      createdAtMs: Date.parse(t.created_at),
      retryClaimedAtMs: t.settle_retry_at ? Date.parse(t.settle_retry_at) : null,
    }, now);
    if (!due) { skipped++; continue; }
    // Claim it so two overlapping runs never work the same trade.
    const { data: claimed } = await supabaseAdmin
      .from("trades")
      .update({ settle_retry_at: new Date(now).toISOString() })
      .eq("id", t.id)
      .eq("status", "matched")
      .is("settle_started_at", null)
      .or(`settle_retry_at.is.null,settle_retry_at.lt.${cutoff}`)
      .select("id");
    if (!claimed?.length) { skipped++; continue; }
    await supabaseAdmin.from("trade_events").insert({
      trade_id: t.id, actor_id: null, event: "settle_resumed",
      detail: { ageMs: now - Date.parse(t.created_at), retried_before: t.settle_retry_at != null },
    });
    try {
      const { autoSettleTrades } = await import("@/lib/autosettle.server");
      await autoSettleTrades([t.id]);
      started++;
    } catch (e) {
      console.error("[settle-resume]", t.id, e instanceof Error ? e.message : e);
    }
  }
  return { found: data?.length ?? 0, started, skipped };
}
