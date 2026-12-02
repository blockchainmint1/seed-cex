// Ends the old account's link when a wallet moves its link to another Seeds account (rules: move-link-rules.ts).
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { OldAccountActivity } from "./move-link-rules";

const SWAP_DONE = ["done", "failed", "declined", "expired", "cancelled", "kept_usdc", "kept_mid", "refunded"];
const TRADE_DONE = ["released", "settled", "arbitrated", "timed_out", "refunded"];
const P2P_DONE = ["cancelled", "closed", "released", "refunded", "completed", "expired", "timed_out"];
const WD_DONE = ["done", "sent", "failed", "cancelled", "declined", "expired", "refunded"];
const notIn = (v: string[]) => `(${v.map((s) => `"${s}"`).join(",")})`;

async function count(q: PromiseLike<{ count: number | null }>): Promise<number> {
  const { count: c } = await q;
  return c ?? 0;
}

export async function oldAccountActivity(userId: string): Promise<OldAccountActivity> {
  const head = { count: "exact" as const, head: true };
  const swaps = await Promise.all((["dex_swaps", "two_step_swaps", "relay_swaps", "wrapped_chains"] as const).map((t) =>
    count(supabaseAdmin.from(t).select("id", head).eq("user_id", userId).not("status", "in", notIn(SWAP_DONE)))));
  return {
    swapsRunning: swaps.reduce((a, b) => a + b, 0),
    tradesSettling: await count(supabaseAdmin.from("trades").select("id", head)
      .or(`maker_id.eq.${userId},taker_id.eq.${userId}`).not("status", "in", notIn(TRADE_DONE))),
    p2pRunning: await count(supabaseAdmin.from("p2p_trades").select("id", head)
      .or(`seller_id.eq.${userId},buyer_id.eq.${userId}`).not("status", "in", notIn(P2P_DONE))),
    loansOpen: await count(supabaseAdmin.from("loans").select("id", head)
      .or(`borrower_id.eq.${userId},lender_id.eq.${userId}`).neq("status", "closed")),
    withdrawalsRunning: await count(supabaseAdmin.from("withdrawals").select("id", head)
      .eq("user_id", userId).not("status", "in", notIn(WD_DONE))),
  };
}

/** When this wallet's link last moved (the old link is kept, marked "moved"). */
export async function lastMoveAt(identityAddress: string): Promise<string | null> {
  const { data } = await supabaseAdmin.from("hme_links").select("revoked_at")
    .eq("identity_address", identityAddress).eq("revoked_by", "moved")
    .order("revoked_at", { ascending: false }).limit(1).maybeSingle();
  return data?.revoked_at ?? null;
}

/** Revoke the old account's link for this wallet, delete its key copy, cancel what's waiting on it. */
export async function endOldLink(oldUserId: string, identityAddress: string): Promise<number> {
  const { data: links, error } = await supabaseAdmin.from("hme_links")
    .update({ status: "revoked", revoked_at: new Date().toISOString(), revoked_by: "moved", key_ciphertext: null })
    .eq("user_id", oldUserId).eq("identity_address", identityAddress).eq("status", "active").select("id");
  if (error) throw new Error("Could not move the link. Try again.");
  const { cancelApprovals } = await import("@/lib/pocket-send/approvals.server");
  for (const l of links ?? []) {
    await supabaseAdmin.from("hme_trade_proposals").update({ status: "expired" }).eq("link_id", l.id).eq("status", "pending");
    await cancelApprovals({ linkId: l.id }, "This wallet's link moved to another Seeds account.").catch(() => 0);
  }
  // Open orders would trade from a pocket this account no longer reaches.
  const { data: orders } = await supabaseAdmin.from("orders").update({ status: "cancelled" })
    .eq("user_id", oldUserId).in("status", ["open", "partial"]).select("id");
  if (orders?.length) {
    const { endOrderApprovals } = await import("@/lib/order-approval/order-approval.server");
    await endOrderApprovals(orders.map((o) => o.id), "This wallet's link moved to another Seeds account.");
  }
  return links?.length ?? 0;
}

export async function warnMoveBoth(oldUserId: string, newUserId: string) {
  const { warnOwner } = await import("@/lib/approval-pin/method.server");
  await warnOwner(oldUserId, "HME Wallet link moved",
    "Your HME Wallet's link moved to a different Seeds account. This account can no longer trade from that pocket, and its open orders were cancelled. The coins stay in the wallet.");
  await warnOwner(newUserId, "HME Wallet link moved",
    "Your HME Wallet's link moved to this Seeds account from another one. It counts as a new link, so the usual wait before withdrawals applies.");
}
