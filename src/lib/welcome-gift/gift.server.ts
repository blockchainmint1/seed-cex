import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { p2pkhAddress } from "@/lib/pockets/encode";
import { broadcastFor, confirmationsFor, feeRateFor, loadUtxosFor } from "@/lib/utxo/io.server";
import { rpc } from "@/lib/rpc.server";
import { giftReviewActions, giftSendingAllowed, WELCOME_GIFT_REVIEWED, type GiftWalletStatus } from "./rules";
import { giftWalletConfigured, giftWalletSigner } from "./kms.server";
import { giftEvidenceMatches, planGift, signGift } from "./tx";

/** A public-only funding address; refuse if any member link already uses it. */
export async function dedicatedGiftWallet() {
  const signer = await giftWalletSigner();
  const address = p2pkhAddress([66], signer.publicKey);
  const { data, error } = await supabaseAdmin.from("pocket_addresses").select("link_id").eq("coin", "TXC").eq("address", address).limit(1);
  if (error || data?.length) throw new Error("The gift funding wallet must be separate from member wallets.");
  return { signer, address };
}

export async function giftStatus(): Promise<GiftWalletStatus> {
  const [settings, rows, pending, confirmed, review] = await Promise.all([
    supabaseAdmin.from("txc_gift_settings").select("enabled,daily_budget_txc").eq("id", true).single(),
    supabaseAdmin.from("txc_welcome_gifts").select("id,user_id,to_address,status,txid,raw_hex,claimed_at,error_note,created_at").order("created_at", { ascending: false }).limit(12),
    supabaseAdmin.from("txc_welcome_gifts").select("id", { count: "exact", head: true }).eq("status", "pending"),
    supabaseAdmin.from("txc_welcome_gifts").select("id", { count: "exact", head: true }).eq("status", "confirmed"),
    supabaseAdmin.from("txc_welcome_gifts").select("id", { count: "exact", head: true }).in("status", ["needs_review", "signing"]),
  ]);
  if (settings.error || !settings.data || rows.error || pending.error || confirmed.error || review.error) throw new Error("Couldn't load the TXC gift records.");
  let address: string | null = null;
  let balanceTxc: number | null = null;
  let walletNote: string | null = null;
  const configured = giftWalletConfigured();
  if (configured) {
    try {
      const wallet = await dedicatedGiftWallet();
      address = wallet.address;
      const coins = await loadUtxosFor("txc", address);
      balanceTxc = coins.filter((c) => (c.height ?? 0) > 0).reduce((sum, c) => sum + c.amount, 0);
    } catch { walletNote = "The dedicated wallet needs attention. Funding address unavailable; do not send TXC yet."; address = null; }
  }
  const memberIds = [...new Set((rows.data ?? []).map((r) => r.user_id))];
  const names = new Map<string, string>();
  if (memberIds.length) {
    const profiles = await supabaseAdmin.from("profiles").select("id,display_name").in("id", memberIds);
    if (profiles.error) throw new Error("Couldn't load gift recipients.");
    for (const p of profiles.data ?? []) names.set(p.id, p.display_name || p.id.slice(0, 8));
  }
  return {
    reviewed: WELCOME_GIFT_REVIEWED, configured: configured && address !== null, enabled: settings.data.enabled,
    dailyBudgetTxc: settings.data.daily_budget_txc, address, balanceTxc, walletNote,
    pending: pending.count ?? 0, confirmed: confirmed.count ?? 0, needsReview: review.count ?? 0,
    recent: (rows.data ?? []).map((r) => ({ id: r.id, member: names.get(r.user_id) ?? r.user_id.slice(0, 8), address: r.to_address, status: r.status, txid: r.txid, note: r.error_note, at: r.created_at,
      actions: giftReviewActions({ status: r.status, signed: Boolean(r.raw_hex), claimedAtMs: r.claimed_at ? Date.parse(r.claimed_at) : null, nowMs: Date.now() }) })),
  };
}

async function markReview(id: string, note: string): Promise<void> {
  const { error } = await supabaseAdmin.from("txc_welcome_gifts").update({ status: "needs_review", error_note: note }).eq("id", id).in("status", ["signing", "signed", "sent"]);
  if (error) throw new Error("Couldn't record gift review status.");
}

/** Dormant until audit + configured dedicated key + admin switch + daily budget. */
export async function advanceWelcomeGifts(): Promise<{ state: string }> {
  if (!WELCOME_GIFT_REVIEWED || !giftWalletConfigured()) return { state: "not_ready" };
  const settings = await supabaseAdmin.from("txc_gift_settings").select("enabled,daily_budget_txc").eq("id", true).single();
  if (settings.error || !settings.data) throw new Error("Couldn't check gift settings.");
  if (!giftSendingAllowed({ reviewed: WELCOME_GIFT_REVIEWED, configured: giftWalletConfigured(), enabled: settings.data.enabled, dailyBudgetTxc: settings.data.daily_budget_txc })) return { state: "paused" };

  const open = await supabaseAdmin.from("txc_welcome_gifts").select("id,link_id,user_id,status,txid,raw_hex,unsigned_hex,funding_address").in("status", ["signing", "signed", "sent", "needs_review"]).limit(1);
  if (open.error) throw new Error("Couldn't read gift progress.");
  const waiting = open.data?.[0];
  if (waiting) {
    if (waiting.status === "signing" || waiting.status === "needs_review") return { state: "needs_review" };
    if (!waiting.raw_hex || !waiting.unsigned_hex || !waiting.txid || !giftEvidenceMatches(waiting.unsigned_hex, waiting.raw_hex, waiting.txid)) {
      await markReview(waiting.id, "Saved gift transaction needs review; no replacement send is allowed.");
      return { state: "needs_review" };
    }
    const depth = await confirmationsFor("txc", waiting.txid);
    if (depth !== null && depth >= 1) {
      const { error } = await supabaseAdmin.from("txc_welcome_gifts").update({ status: "confirmed", confirmed_at: new Date().toISOString(), error_note: null }).eq("id", waiting.id).in("status", ["signed", "sent"]);
      if (error) throw new Error("Couldn't record gift confirmation.");
      return { state: "confirmed" };
    }
    const active = await supabaseAdmin.from("hme_links").select("id").eq("id", waiting.link_id).eq("user_id", waiting.user_id).eq("status", "active").maybeSingle();
    if (active.error || !active.data) {
      await markReview(waiting.id, "Wallet link changed while a gift was waiting; verify the saved transaction before continuing.");
      return { state: "needs_review" };
    }
    // A sent transaction missing from a provider is not proof of failure. Only the exact saved bytes can resume.
    if (depth === null) {
      try {
        const result = await broadcastFor("txc", waiting.raw_hex);
        if (result.toLowerCase() !== waiting.txid) throw new Error("Unexpected gift transaction identifier");
      } catch {
        const { error } = await supabaseAdmin.from("txc_welcome_gifts").update({ error_note: "Send outcome is not yet confirmed; only this same transaction may be retried." }).eq("id", waiting.id);
        if (error) throw new Error("Couldn't record gift send uncertainty.");
        return { state: "waiting" };
      }
    }
    const { error } = await supabaseAdmin.from("txc_welcome_gifts").update({ status: "sent", error_note: null }).eq("id", waiting.id).eq("status", "signed");
    if (error) throw new Error("Couldn't record gift send progress.");
    return { state: "waiting" };
  }

  // Read funding first: an empty wallet must not claim a gift or strand a member's queue entry.
  const { signer, address } = await dedicatedGiftWallet();
  const [coins, rate] = await Promise.all([loadUtxosFor("txc", address, { atLeast: 1.01 }), feeRateFor("txc")]);
  if (coins.filter((c) => (c.height ?? 0) > 0).reduce((sum, c) => sum + c.amount, 0) < 1.01) return { state: "needs_funding" };
  const claimed = await supabaseAdmin.rpc("claim_txc_welcome_gift");
  if (claimed.error) throw new Error("Couldn't claim a welcome gift.");
  const gift = claimed.data?.[0];
  if (!gift?.claim_token) return { state: "idle" };
  try {
    const plan = planGift({ publicKey: signer.publicKey, from: address, to: gift.to_address, utxos: coins, feeRate: rate });
    const prepared = await supabaseAdmin.rpc("prepare_txc_gift", {
      _id: gift.id, _claim: gift.claim_token, _funding: address, _unsigned: plan.unsignedHex, _fee: plan.feeSats,
      _inputs: plan.inputs.map((i) => ({ txid: i.txid, vout: i.vout })),
    });
    if (prepared.error || prepared.data !== true) throw new Error("Gift inputs could not be reserved.");
    const signed = await signGift(plan, signer);
    const acceptance = await rpc<{ allowed: boolean }[]>("txc", "testmempoolaccept", [[signed.hex]]);
    if (acceptance[0]?.allowed !== true) throw new Error("The TXC node did not accept the prepared gift.");
    const recorded = await supabaseAdmin.rpc("record_txc_gift_send", { _id: gift.id, _claim: gift.claim_token, _raw: signed.hex, _txid: signed.txid });
    if (recorded.error || recorded.data !== true) throw new Error("Gift transaction could not be recorded.");
    // The next authenticated callback submits the persisted transaction. No broadcast before durable recording.
    return { state: "signed" };
  } catch {
    // Never recycle a claim, even if signing was interrupted: review it instead of making another payment.
    await markReview(gift.id, "Gift preparation was interrupted. Nothing new will be sent until the saved records are reviewed.");
    return { state: "needs_review" };
  }
}
/** Audit WG1: an admin's reviewed way out of a stuck gift. Called only after requireAdmin. */
export async function resolveGiftReview(actorId: string, id: string, action: "rebroadcast" | "cancel", note: string): Promise<void> {
  const { data: g, error } = await supabaseAdmin.from("txc_welcome_gifts").select("status,raw_hex,unsigned_hex,txid").eq("id", id).maybeSingle();
  if (error || !g) throw new Error("Couldn't find that gift.");
  // Resend only bytes that still match the saved unsigned transaction and txid.
  if (action === "rebroadcast" && (!g.raw_hex || !g.unsigned_hex || !g.txid || !giftEvidenceMatches(g.unsigned_hex, g.raw_hex, g.txid))) {
    throw new Error("The saved transaction doesn't check out, so it can't be resent. Leave this gift for the auditor.");
  }
  const { data, error: e2 } = await supabaseAdmin.rpc("resolve_txc_gift_review", { _actor: actorId, _id: id, _action: action, _note: note });
  if (e2 || data !== true) throw new Error(e2?.message && /review|resend|cancel|note/i.test(e2.message) ? e2.message : "Couldn't resolve that gift.");
}
