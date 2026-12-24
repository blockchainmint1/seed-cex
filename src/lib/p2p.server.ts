/**
 * Peer-to-peer marketplace engine ("lock + watch").
 *
 * Sellers keep coins in their own authorized trading pocket. When a buyer opens
 * a trade we reserve that amount against the pocket's live on-chain balance and
 * keep re-checking it; if the pocket drops below what's reserved the trade is
 * flagged and the seller's score takes the hit. Release normally sends straight
 * from the seller's HME pocket after the seller taps Approve in Telegram. Bobby's
 * narrow exception: one admin with a fresh authenticator code may recover a
 * disputed trade after a recorded Seeds technical failure.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { LegId } from "@/lib/chains";
import { P2P_ASSETS, type P2pAsset } from "@/lib/p2p-config";
import { releasedForSeller, sellerLostDispute } from "@/lib/p2p-score";
import { isP2pEmergencyApproval, P2P_RELEASE_ATTEMPT_COLS, p2pEmergencyState, p2pExecutionProblem, p2pStatusAttempt } from "@/lib/p2p-emergency";
import type { ApprovalRow } from "@/lib/pocket-send/approvals.server";

export const LIVE_STATUSES = ["open", "paid", "disputed"] as const;

export function legFor(asset: P2pAsset): LegId {
  return P2P_ASSETS[asset].leg;
}

/**
 * Live balance in the seller's HME trading pocket, or null when the pocket can't
 * send yet (no instant-access link, two-factor after the link, no Telegram) or
 * can't be read. A pocket that can't send never counts as verified liquidity.
 */
export async function pocketBalance(sellerId: string, asset: P2pAsset): Promise<number | null> {
  return (await pocketStatus(sellerId, asset)).balance;
}

/**
 * Balance plus the plain reason it isn't usable. `display` (seller desk, "funds verified"
 * labels) reads TXC/ISK from the explorer index first; opening/watching a trade leaves it
 * off and reads our own node.
 */
export async function pocketStatus(sellerId: string, asset: P2pAsset, opts: { display?: boolean } = {}): Promise<{ balance: number | null; blocker: string | null }> {
  const { pocketSender, pocketLegBalance } = await import("@/lib/pocket-send/pocket.server");
  const leg = legFor(asset);
  const s = await pocketSender(sellerId, leg);
  if (!s.ok) return { balance: null, blocker: s.reason };
  if (leg === "xmr") {
    const { moneroSignerReady } = await import("@/lib/monero/rpc.server");
    if (!moneroSignerReady()) return { balance: null, blocker: "Seeds' Monero signer isn't connected yet." };
    const { moneroBlocker } = await import("@/lib/monero/rules");
    const { isTesterUser } = await import("@/lib/ai/execute.server");
    const gate = moneroBlocker(await isTesterUser(sellerId));
    if (gate) return { balance: null, blocker: gate };
    const { requestWatch } = await import("@/lib/monero/wallet.server");
    await requestWatch(sellerId, s.link.id, s.address);
  }
  if (leg === "btc") {
    const { p2pBtcBlocker } = await import("@/lib/btc/p2p-btc");
    const { isTesterUser } = await import("@/lib/ai/execute.server");
    const gate = p2pBtcBlocker(await isTesterUser(sellerId));
    if (gate) return { balance: null, blocker: gate };
  }
  // Balance only: P2P reserves the coin itself; the actual send re-checks fees.
  const b = await pocketLegBalance(s.address, leg, 0, { balanceOnly: true, display: opts.display === true });
  return { balance: b.balance, blocker: b.balance === null ? (b.reason ?? "Couldn't read your pocket") : null };
}

export async function lockedAmount(sellerId: string, asset: string, excludeTradeId?: string) {
  let q = supabaseAdmin
    .from("p2p_trades")
    .select("id, asset, crypto_amount, reserve_asset, reserve_amount")
    .eq("seller_id", sellerId)
    .in("status", [...LIVE_STATUSES]);
  if (excludeTradeId) q = q.neq("id", excludeTradeId);
  const { data } = await q;
  return (data ?? []).filter((t) => (t.reserve_asset ?? t.asset) === asset)
    .reduce((s, t) => s + Number(t.reserve_asset ? t.reserve_amount : t.crypto_amount), 0);
}

/**
 * Everything already set aside from this coin: live P2P sales plus open exchange orders
 * and exchange trades still being paid (set-asides.server.ts). Use this for "free to use";
 * lockedAmount (P2P only) is for the P2P watch, where P2P sales come first.
 */
export async function setAsideAmount(userId: string, asset: string): Promise<number> {
  const a = P2P_ASSETS[asset as P2pAsset];
  if (!a) return lockedAmount(userId, asset);
  const { setAsideFor } = await import("@/lib/set-asides.server");
  return (await setAsideFor(userId, a.leg)).total;
}

/** Refresh an offer's cached verified balance (balance minus what's already reserved). */
export async function refreshOffer(offerId: string) {
  const { data: offer } = await supabaseAdmin
    .from("p2p_offers")
    .select("id, seller_id, asset, side")
    .eq("id", offerId)
    .maybeSingle();
  if (!offer) return null;
  if (offer.side === "buy") return 0; // buy ads have no coins to verify
  // Display figure only ("funds verified"); openTrade re-reads the pocket from our node.
  const [{ balance: bal }, locked] = await Promise.all([
    pocketStatus(offer.seller_id, offer.asset as P2pAsset, { display: true }),
    setAsideAmount(offer.seller_id, offer.asset).catch(() => Infinity),
  ]);
  const available = Math.max(0, Number(((bal ?? 0) - locked).toFixed(8))); // QA-0019
  await supabaseAdmin
    .from("p2p_offers")
    .update({ verified_balance: available, verified_at: new Date().toISOString() })
    .eq("id", offerId);
  return available;
}

export async function systemMessage(tradeId: string, body: string) {
  await supabaseAdmin.from("p2p_messages").insert({ trade_id: tradeId, sender_id: null, body });
}

async function p2pAdminName(adminId: string): Promise<string> {
  const [{ data: p2p }, { data: profile }] = await Promise.all([
    supabaseAdmin.from("p2p_profiles").select("handle").eq("user_id", adminId).maybeSingle(),
    supabaseAdmin.from("profiles").select("display_name").eq("id", adminId).maybeSingle(),
  ]);
  return p2p?.handle ?? profile?.display_name ?? "Seeds admin";
}

const html = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Expire unpaid trades and flag any whose seller pocket no longer covers the reservation. */
export async function watchTrade(tradeId: string) {
  const { data: t } = await supabaseAdmin.from("p2p_trades").select("*").eq("id", tradeId).maybeSingle();
  if (!t) return null;
  if (t.status === "open" && new Date(t.expires_at).getTime() < Date.now()) {
    const { data: expired, error } = await supabaseAdmin.rpc("cancel_p2p_trade", { _trade: t.id, _actor: t.seller_id, _resolution: "expired" });
    if (error || !expired) return t; // a release claim won the race; the next watch re-reads it
    await systemMessage(t.id, "Payment window ran out — trade cancelled, coins unreserved.");
    await Promise.all([
      p2pAlert(t.seller_id, t.id, `Trade expired — the buyer didn't pay in time. Your ${t.crypto_amount} ${t.asset} is unreserved.`),
      p2pAlert(t.buyer_id, t.id, `Your trade for ${t.crypto_amount} ${t.asset} expired — the payment window ran out.`),
    ]);
    return { ...t, status: "cancelled" };
  }
  if ((t.status === "open" || t.status === "paid") && !t.flagged_reason) {
    const reserveAsset = (t.reserve_asset ?? t.asset) as P2pAsset;
    const reserveAmount = Number(t.reserve_asset ? t.reserve_amount : t.crypto_amount);
    const bal = await pocketBalance(t.seller_id, reserveAsset);
    const others = await lockedAmount(t.seller_id, reserveAsset, t.id);
    // Once a mirror's TSD payment is recorded, that exact input is with the bridge,
    // not missing from the pocket. The trade keeps the whole reservation regardless.
    let converting = 0;
    if (t.reserve_asset === "TSD" && t.conversion_route_id) {
      const { data: route, error } = await supabaseAdmin.from("tsd_routes").select("amount_in,tsd_txid,bridge_out_txid").eq("id", t.conversion_route_id).maybeSingle();
      if (error) return { ...t, flagged_reason: "Couldn't verify the mirrored conversion's TSD coverage." };
      if (route && (route.tsd_txid || route.bridge_out_txid)) converting = Number(route.amount_in);
    }
    if (bal !== null && bal + converting + 1e-8 < others + reserveAmount) {
      const reason = `Seller's trading pocket dropped to ${bal} ${reserveAsset} — below the reserved amount${converting ? ` after ${converting} ${reserveAsset} went to the approved USDC conversion` : ""}.`;
      await supabaseAdmin.from("p2p_trades").update({ flagged_reason: reason }).eq("id", t.id);
      await systemMessage(t.id, `⚠ ${reason} Do NOT send payment until this clears. If you already paid, open a dispute.`);
      await Promise.all([
        p2pAlert(t.buyer_id, t.id, `⚠ Trade flagged: ${reason} Don't send payment until it clears.`),
        p2pAlert(t.seller_id, t.id, `⚠ Your trade was flagged: ${reason} Put the coins back in your trading pocket.`),
      ]);
      return { ...t, flagged_reason: reason };
    }
  }
  return t;
}

export async function p2pReleaseAttempts(tradeId: string) {
  const { data, error } = await supabaseAdmin.from("send_approvals")
    .select(P2P_RELEASE_ATTEMPT_COLS)
    .eq("purpose", "p2p_release").eq("ref_id", tradeId)
    .order("created_at", { ascending: false });
  if (error) throw new Error("Couldn't check earlier release attempts. Nothing new was sent.");
  return data ?? [];
}

/**
 * Release step 1: ask the seller to approve the send in Telegram. Nothing moves
 * here. Returns once the request is out; the send happens when they tap Approve.
 * oneTap (the buyer just marked the trade paid): the same request, sent as the seller's
 * "buyer paid" alert with a longer life, so no sign-in is needed. Never used with a ruling.
 */
export async function releaseTrade(tradeId: string, actorId: string, resolution?: string, oneTap = false) {
  const { data: t } = await supabaseAdmin.from("p2p_trades").select("*").eq("id", tradeId).maybeSingle();
  if (!t) throw new Error("Trade not found");
  if (!["open", "paid", "disputed"].includes(t.status)) throw new Error(`Trade is ${t.status}`);
  if ((await p2pReleaseAttempts(t.id)).some(isP2pEmergencyApproval)) {
    throw new Error("This dispute already has an emergency release ruling. The seller cannot start a different release.");
  }
  // A frozen seller's own release waits for the team; a release ordered by a dispute ruling may go ahead.
  if (!resolution) {
    const { tradingFrozenReason } = await import("@/lib/settle/confirm.server");
    const frozen = await tradingFrozenReason(t.seller_id);
    if (frozen) throw new Error(actorId === t.seller_id ? frozen : "The seller's account is on hold for a team review. Open a dispute so the team can sort out this trade.");
  }
  const { isMirrorTrade, mirrorApprovalMeta, P2P_MIRROR_OPEN, P2P_MIRROR_PAUSED } = await import("./p2p-mirror");
  const mirrored = isMirrorTrade(t);
  if (mirrored && !P2P_MIRROR_OPEN) throw new Error(P2P_MIRROR_PAUSED);
  const leg = legFor(t.asset as P2pAsset);
  const { pocketSender, pocketLegBalance, coverProblem, validDestination } = await import("@/lib/pocket-send/pocket.server");
  const s = await pocketSender(t.seller_id, leg);
  if (!s.ok) throw new Error(actorId === t.seller_id ? s.reason : `The seller's pocket can't send yet: ${s.reason}`);
  if (!(await validDestination(leg, t.buyer_address))) throw new Error("The buyer's receiving address isn't valid for this coin");
  const amount = Number(t.crypto_amount);
  if (!mirrored) {
    const problem = coverProblem(leg, await pocketLegBalance(s.address, leg, amount), amount, true);
    if (problem) throw new Error(problem);
  }
  let mirrorMeta: Record<string, unknown> = {};
  if (mirrored) {
    const { receiveAddress } = await import("@/lib/pocket-send/pocket.server");
    const txc = await receiveAddress(t.seller_id, "tsd");
    if (!txc) throw new Error("The seller's TSD pocket is no longer verified. Nothing was sent.");
    const { freeTsdFor } = await import("./xchain/tsd-route.server");
    const free = await freeTsdFor(t.seller_id, txc, undefined, t.id);
    const reserve = Number(t.reserve_amount);
    if (free === null || free + 1e-8 < reserve) throw new Error("The seller's free TSD no longer covers this mirrored sale. Nothing was sent.");
    const { pocketFeeProblem } = await import("@/lib/pocket-send/pocket.server");
    const feeProblem = await pocketFeeProblem("usdc", s.address, t.buyer_address, amount, await pocketLegBalance(s.address, "usdc", 0));
    if (feeProblem) throw new Error(feeProblem);
    mirrorMeta = mirrorApprovalMeta({ reserveAmount: reserve, txcAddress: txc, evmAddress: s.address });
  }

  const { requestSendApproval } = await import("@/lib/pocket-send/approvals.server");
  const deliveryNote = t.outside_delivery ? "\nDelivery to an address outside Seeds." : "";
  const what = mirrored
    ? `Mirrored P2P sale · $${Number(t.fiat_amount).toFixed(2)}. Convert up to ${Number(t.reserve_amount).toFixed(2)} TSD and send exactly ${amount.toFixed(2)} USDC to this buyer. If conversion stalls, the buyer waits for USDC; no TSD substitute or second payment.`
    : `${resolution ? "P2P trade · released by Seeds after a dispute review" : `P2P sale · $${Number(t.fiat_amount).toFixed(2)}`}${deliveryNote}`;
  const tap = oneTap && !resolution && actorId === t.seller_id;
  const { oneTapText, P2P_ONE_TAP_TTL_MS, P2P_ONE_TAP_APPROVE_LABEL } = await import("./p2p-one-tap");
  const ap = await requestSendApproval({
    userId: t.seller_id, linkId: s.link.id, purpose: "p2p_release", refId: t.id, leg, amount,
    from: s.address, to: t.buyer_address,
    what,
    ...(tap ? {
      text: oneTapText({ fiat: Number(t.fiat_amount), method: t.payment_method, amount: String(t.crypto_amount), asset: t.asset, to: t.buyer_address, what, tradeUrl: `${SITE}/p2p/trade/${t.id}` }),
      ttlMs: P2P_ONE_TAP_TTL_MS, approveLabel: P2P_ONE_TAP_APPROVE_LABEL,
    } : {}),
    asset: t.asset,
    meta: { resolution: resolution ?? null, actor_id: actorId, ...(tap ? { one_tap: "1" } : {}), ...mirrorMeta },
    afterInsert: async (row) => {
      if (isP2pEmergencyApproval(row)) throw new Error("This trade already has an emergency release ruling. Refresh and check its status.");
      const { error } = await supabaseAdmin.rpc("guard_p2p_release_request", { _approval: row.id });
      if (error) throw new Error(error.message);
    },
  });
  await systemMessage(t.id, mirrored
    ? `Mirrored release requested — the seller's one approval covers up to ${Number(t.reserve_amount).toFixed(2)} TSD and exactly ${amount.toFixed(2)} USDC to the buyer. Nothing converts until approval.`
    : tap ? (ap.needs_tap ? "The seller was sent a one-tap approval in Telegram. Nothing moves until they approve." : "Release requested. The seller approves it with their Seeds PIN.")
    : "Release requested — waiting for the seller to approve the send in Telegram.");
  return { pending: true as const, approvalId: ap.id, expiresAt: ap.expires_at, needsTap: ap.needs_tap };
}

/** Bobby's emergency exception: a recorded Seeds fault, a dispute and a fresh admin code. */
export async function forceP2pRelease(tradeId: string, actorId: string, codeVerifiedAt: string) {
  const { data: t } = await supabaseAdmin.from("p2p_trades").select("*").eq("id", tradeId).maybeSingle();
  if (!t) throw new Error("Trade not found");
  if (t.status !== "disputed") throw new Error("Only an open P2P dispute can use emergency release.");
  if (t.reserve_asset) throw new Error("A mirrored sale must finish its original USDC conversion; emergency direct delivery is not allowed.");
  const emergency = p2pEmergencyState(await p2pReleaseAttempts(t.id));
  if (!emergency.available) throw new Error(emergency.reason);

  const leg = legFor(t.asset as P2pAsset);
  const { pocketSender, pocketLegBalance, coverProblem, validDestination } = await import("@/lib/pocket-send/pocket.server");
  const s = await pocketSender(t.seller_id, leg);
  if (!s.ok) throw new Error(`The seller's pocket can't send yet: ${s.reason}`);
  if (!(await validDestination(leg, t.buyer_address))) throw new Error("The buyer's receiving address isn't valid for this coin");
  const amount = Number(t.crypto_amount);
  const problem = coverProblem(leg, await pocketLegBalance(s.address, leg, amount), amount, true);
  if (problem) throw new Error(problem);

  const { data: approvalId, error } = await supabaseAdmin.rpc("force_p2p_release", {
    _trade: t.id,
    _admin: actorId,
    _code_verified_at: codeVerifiedAt,
    _source: emergency.sourceApprovalId,
    _link: s.link.id,
    _leg: leg,
    _from: s.address,
  });
  if (error || !approvalId) throw new Error(error?.message ?? "Couldn't record the emergency ruling. Nothing was sent.");
  const { data: ruling, error: rulingError } = await supabaseAdmin.from("p2p_forced_releases").select("admin_id").eq("approval_id", approvalId).maybeSingle();
  if (rulingError || !ruling) throw new Error("The emergency authorization exists, but its audit record could not be read. Refresh before taking further action.");
  const adminName = await p2pAdminName(ruling.admin_id);
  await systemMessage(t.id, `Seeds admin ${adminName} authorized an emergency release after a recorded technical failure. Sending ${t.crypto_amount} ${t.asset} now; no seller approval is required.`);
  const txid = await continueP2pRelease(t.id);
  if (txid) return { txid };

  const forced = (await p2pReleaseAttempts(t.id)).find((a) => a.id === approvalId);
  if (forced?.txid) {
    throw new Error(`Transaction ${forced.txid} was saved, but its network outcome is uncertain. Seeds will not create a second payment; the team must check the chain.`);
  }
  if (forced?.status === "used" && forced.error) throw new Error(forced.error);
  if (forced?.status === "expired" || forced?.status === "cancelled") {
    throw new Error("The emergency authorization ended before a transaction was recorded. Enter a fresh code to make a new ruling.");
  }
  throw new Error("The emergency authorization was recorded, but sending is not confirmed. Refresh and check its status before taking further action.");
}

/**
 * Release step 2 (after a Telegram decision): send if approved, or tell both sides
 * it didn't happen. Safe to call more than once.
 */
export async function continueP2pRelease(tradeId: string) {
  const { data: t } = await supabaseAdmin.from("p2p_trades").select("*").eq("id", tradeId).maybeSingle();
  if (!t) return null;
  const leg = legFor(t.asset as P2pAsset);
  const { recordApprovalTx, recordApprovalError } = await import("@/lib/pocket-send/approvals.server");
  const ap = p2pStatusAttempt(await p2pReleaseAttempts(t.id));
  if (!ap) return null;

  if (ap.status === "declined" || ap.status === "expired" || ap.status === "cancelled") {
    if (!["open", "paid", "disputed"].includes(t.status)) return null;
    if (isP2pEmergencyApproval(ap)) {
      await systemMessage(t.id, "The emergency release authorization ended before a transaction was recorded. Nothing was sent; the coins stay reserved.");
      await Promise.all([
        p2pAlert(t.seller_id, t.id, `The emergency release of ${t.crypto_amount} ${t.asset} ended before a transaction was recorded. Nothing was sent.`),
        p2pAlert(t.buyer_id, t.id, `The emergency release of ${t.crypto_amount} ${t.asset} ended before a transaction was recorded. Nothing was sent.`),
      ]);
      return null;
    }
    const word = ap.status === "declined" ? "declined" : ap.status === "expired" ? "wasn't approved in time" : "was cancelled";
    await systemMessage(t.id, `The release ${word === "declined" ? "was declined" : word} in Telegram. Nothing was sent; the coins stay reserved.`);
    await p2pAlert(t.seller_id, t.id, `The release of ${t.crypto_amount} ${t.asset} ${word === "declined" ? "was declined" : word}. Nothing was sent. Tap Release on the trade page when you're ready.`);
    return null;
  }
  if (t.reserve_asset === "TSD" && t.asset === "USDC" && (ap.status === "approved" || ap.status === "used")) {
    try {
      const { continueP2pMirrorRelease } = await import("./p2p-mirror.server");
      return await continueP2pMirrorRelease(t.id, ap.id);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Mirrored conversion failed";
      await recordApprovalError(ap.id, msg);
      await systemMessage(t.id, `${msg} The buyer keeps waiting for USDC; no TSD substitute or replacement payment is allowed.`);
      return null;
    }
  }
  if (ap.status !== "approved") return null;
  if (!["open", "paid", "disputed"].includes(t.status)) return null;
  const apMeta = ap.meta && typeof ap.meta === "object" ? ap.meta as Record<string, unknown> : {};
  const resolved = Boolean(apMeta.resolution);
  if (!resolved) {
    const { tradingFrozenReason } = await import("@/lib/settle/confirm.server");
    if (await tradingFrozenReason(t.seller_id)) {
      await systemMessage(t.id, "Release paused: the seller's account is on hold for a team review. Nothing was sent; the coins stay reserved.");
      return null;
    }
  }

  const { pocketSender, sendFromPocket } = await import("@/lib/pocket-send/pocket.server");
  const s = await pocketSender(t.seller_id, leg);
  if (!s.ok) {
    await p2pAlert(t.seller_id, t.id, `Couldn't release ${t.crypto_amount} ${t.asset}: ${s.reason}`);
    return null;
  }
  const amount = Number(t.crypto_amount);
  if (ap.asset !== t.asset) {
    await supabaseAdmin.from("send_approvals").update({ status: "cancelled", decided_at: new Date().toISOString(), error: "Replaced because the coin label did not match the trade" }).eq("id", ap.id).eq("status", "approved");
    await systemMessage(t.id, "The older release request used a different coin label than the trade. Nothing was sent; the seller can make a new request.");
    return null;
  }
  const { data: claimed, error: claimError } = await supabaseAdmin.rpc("claim_p2p_release", { _approval: ap.id });
  if (claimError || !claimed) return null; // the trade-wide lock found another claim, a txid or a closed trade
  const spent = claimed as unknown as ApprovalRow;
  const executionProblem = p2pExecutionProblem(spent, { linkId: s.link.id, address: s.address }, { sellerId: t.seller_id, leg, asset: t.asset, amount, to: t.buyer_address });
  if (executionProblem) {
    await recordApprovalError(spent.id, executionProblem);
    await systemMessage(t.id, executionProblem);
    return null;
  }
  let sent: { txid: string };
  let recordedTxid: string | null = null;
  const forced = typeof spent.meta?.forced_by_admin === "string";
  try {
    sent = await sendFromPocket({
      link: s.link, leg, from: s.address, to: t.buyer_address, amount,
      capacity: { kind: "p2p_trade", id: t.id },
      record: async (txid) => {
        await recordApprovalTx(spent.id, txid);
        recordedTxid = txid;
      },
    });
    await recordApprovalTx(spent.id, sent.txid);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Send failed";
    await recordApprovalError(spent.id, msg);
    if (recordedTxid) {
      await systemMessage(t.id, `Release interrupted after transaction ${recordedTxid} was saved. Seeds will not create another payment; the team must check the network.`);
      await Promise.all([
        p2pAlert(t.seller_id, t.id, `⚠ Release of ${t.crypto_amount} ${t.asset} was interrupted after transaction ${recordedTxid} was saved. No second payment will be created; Seeds must check the network.`),
        p2pAlert(t.buyer_id, t.id, `⚠ Your ${t.crypto_amount} ${t.asset} release was interrupted after transaction ${recordedTxid} was saved. No second payment will be created; Seeds must check the network.`),
      ]);
      return null;
    }
    await systemMessage(t.id, `Release failed: ${msg} Nothing was sent.`);
    await p2pAlert(t.seller_id, t.id, `⚠ Release of ${t.crypto_amount} ${t.asset} failed: ${msg}`);
    if (forced) await p2pAlert(t.buyer_id, t.id, `⚠ The emergency release of ${t.crypto_amount} ${t.asset} failed before a transaction was recorded. Nothing was sent.`);
    return null;
  }
  const resolution = (spent.meta?.resolution as string | null | undefined) ?? null;
  const actorId = (spent.meta?.actor_id as string | null | undefined) ?? t.seller_id;
  const { data: completed, error: completeError } = await supabaseAdmin
    .from("p2p_trades")
    .update({
      status: "released",
      released_at: new Date().toISOString(),
      release_txid: sent.txid,
      resolution,
      resolved_by: resolution ? actorId : null,
    })
    .eq("id", t.id)
    .in("status", ["open", "paid", "disputed"])
    .select("id");
  if (completeError || !completed?.length) {
    await systemMessage(t.id, `Transaction ${sent.txid} was sent, but the trade status could not be updated. Seeds will repair the record from the saved transaction; no second payment is allowed.`);
    await Promise.all([
      p2pAlert(t.buyer_id, t.id, `✅ ${t.crypto_amount} ${t.asset} was sent in transaction ${sent.txid}, but the trade record needs repair. No second payment will be created.`),
      p2pAlert(t.seller_id, t.id, `✅ ${t.crypto_amount} ${t.asset} was sent in transaction ${sent.txid}, but the trade record needs repair. No second payment will be created.`),
    ]);
    return sent.txid;
  }
  const forcedBy = forced ? await p2pAdminName(actorId) : null;
  await systemMessage(t.id, `${forced ? `Emergency release by Seeds admin ${forcedBy} after a technical failure` : "Released"}: ${t.crypto_amount} ${t.asset} to the buyer. Transaction ${sent.txid}`);
  await Promise.all([
    p2pAlert(t.buyer_id, t.id, `✅ ${t.crypto_amount} ${t.asset} is on its way to your wallet${forced ? ` after an emergency release authorized by ${html(forcedBy ?? "Seeds admin")}` : ""}.\nTx: <code>${sent.txid}</code>`),
    p2pAlert(t.seller_id, t.id, forced
      ? `⚖️ Seeds admin ${html(forcedBy ?? "Seeds admin")} released ${t.crypto_amount} ${t.asset} to the buyer after the recorded technical failure. Trade complete.\nTx: <code>${sent.txid}</code>`
      : `✅ You released ${t.crypto_amount} ${t.asset} for $${Number(t.fiat_amount).toFixed(2)}. Trade complete.`),
  ]);
  return sent.txid;
}

/* --------------------------------- scoring -------------------------------- */

export type SellerStats = {
  trades: number;
  completionRate: number;
  positive: number;
  negative: number;
  avgReleaseMin: number | null;
  avgResponseMin: number | null;
  volumeUsd: number;
  flags: number;
  disputesLost: number;
  score: number;
};

export async function statsFor(userIds: string[]): Promise<Record<string, SellerStats>> {
  const out: Record<string, SellerStats> = {};
  if (userIds.length === 0) return out;
  const [{ data: trades }, { data: fb }] = await Promise.all([
    supabaseAdmin
      .from("p2p_trades")
      .select("id, seller_id, status, fiat_amount, created_at, seller_seen_at, paid_at, released_at, flagged_reason, resolution, disputed_by")
      .in("seller_id", userIds),
    supabaseAdmin.from("p2p_feedback").select("to_id, positive").in("to_id", userIds),
  ]);
  // QA-0144: releases the team made after a recorded Seeds error never count against the seller.
  const arbitrated = (trades ?? []).filter((t) => t.resolution === "release_by_arbitration").map((t) => t.id);
  const { data: forcedRows } = arbitrated.length
    ? await supabaseAdmin.from("p2p_forced_releases").select("trade_id").in("trade_id", arbitrated)
    : { data: [] as { trade_id: string }[] };
  const seedsError = new Set((forcedRows ?? []).map((f) => f.trade_id));
  for (const id of userIds) {
    const mine = (trades ?? []).filter((t) => t.seller_id === id);
    const done = mine.filter((t) => t.status === "released");
    const lost = mine.filter((t) => sellerLostDispute(t, seedsError.has(t.id))).length;
    const sellerFault = mine.filter((t) => t.resolution === "seller_cancelled").length + lost;
    const finished = done.length + sellerFault;
    const rel = done
      .filter((t) => t.paid_at && t.released_at && !releasedForSeller(t, seedsError.has(t.id))) // Seeds' wait, not the seller's
      .map((t) => (new Date(t.released_at!).getTime() - new Date(t.paid_at!).getTime()) / 60000);
    const resp = mine
      .filter((t) => t.seller_seen_at)
      .map((t) => (new Date(t.seller_seen_at!).getTime() - new Date(t.created_at).getTime()) / 60000);
    const pos = (fb ?? []).filter((f) => f.to_id === id && f.positive).length;
    const neg = (fb ?? []).filter((f) => f.to_id === id && !f.positive).length;
    const flags = mine.filter((t) => t.flagged_reason).length;
    const avg = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
    const avgRelease = avg(rel);
    const completion = finished ? done.length / finished : 1;
    const fbRate = (pos + 1) / (pos + neg + 2);
    const speed = avgRelease === null ? 0.5 : Math.max(0, 1 - avgRelease / 60);
    const exp = Math.min(1, Math.log10(done.length + 1) / 2);
    const score = Math.max(
      0,
      Math.round(40 * completion + 30 * fbRate + 20 * speed + 10 * exp - 15 * flags - 10 * lost),
    );
    out[id] = {
      trades: done.length,
      completionRate: completion,
      positive: pos,
      negative: neg,
      avgReleaseMin: avgRelease,
      avgResponseMin: avg(resp),
      volumeUsd: done.reduce((s, t) => s + Number(t.fiat_amount), 0),
      flags,
      disputesLost: lost,
      score: Math.min(100, score),
    };
  }
  return out;
}

/** Marketplace ranking: trust score, plus verified funds we can actually reach, plus speed. */
export function rankOf(stats: SellerStats, verifiedUsd: number) {
  const funds = 15 * Math.min(1, Math.log10(verifiedUsd + 1) / 5);
  const speed = stats.avgResponseMin === null ? 0 : 10 * Math.max(0, 1 - stats.avgResponseMin / 15);
  return stats.score + funds + speed;
}

/* ------------------------------ market prices ----------------------------- */

/** Live USD reference price for a P2P asset. TSD is the platform dollar (1:1). */
export async function marketPrice(asset: P2pAsset): Promise<number | null> {
  if (asset === "TSD") return 1;
  // CoinMarketCap doesn't quote ISK or ZCU. Use the same last-print / best-book
  // reference as their Seeds TSD markets; a missing book stays unavailable.
  if (asset === "ISK" || asset === "ZCU") {
    const { pairReference } = await import("./autosettle.server");
    return (await pairReference(`${asset}_TSD`)).reference?.price ?? null;
  }
  const { fetchQuotes, TRACKED } = await import("./cmc.server");
  const q = await fetchQuotes(TRACKED);
  const p = q.quotes.find((x) => x.symbol === asset)?.price ?? null;
  if (p && p > 0) return p;
  return asset === "USDC" || asset === "USDT" ? 1 : null;
}

/** The price an offer trades at right now: fixed, or market ± the seller's margin. */
export async function effectivePrice(o: { asset: string; price: unknown; price_mode?: string | null; margin_pct?: unknown }) {
  if (o.price_mode !== "market") return Number(o.price);
  const m = await marketPrice(o.asset as P2pAsset);
  if (!m) return Number(o.price); // feed down: fall back to the seller's last saved price
  return +(m * (1 + Number(o.margin_pct ?? 0) / 100)).toFixed(8);
}

/* ------------------------------ telegram alerts --------------------------- */

const SITE = "https://seeds.honest.money";

export async function p2pAlert(userId: string, tradeId: string, text: string) {
  const { notifyUser } = await import("./telegram.server");
  await notifyUser(userId, "notify_p2p", `🌱 <b>Seeds P2P</b>\n${text}\n\n<a href="${SITE}/p2p/trade/${tradeId}">Open the trade</a>`);
}
