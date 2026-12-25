// Ends the old account's link when a wallet moves its link to another Seeds account (rules: move-link-rules.ts).
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { OldAccountActivity } from "./move-link-rules";

const TRADE_DONE = ["released", "settled", "arbitrated", "timed_out", "refunded"];
const P2P_DONE = ["cancelled", "closed", "released", "refunded", "completed", "expired", "timed_out"];
const WD_DONE = ["cancelled", "confirmed", "failed"]; // pocket_withdrawals terminal statuses
const notIn = (v: string[]) => `(${v.map((s) => `"${s}"`).join(",")})`;

export const MOVE_CHECK_FAILED = "Seeds couldn't check the other account right now. Nothing was changed. Try again in a minute.";

/** Audit ML2: a read error must refuse the move, never count as "nothing running". */
async function count(q: PromiseLike<{ count: number | null; error: unknown }>): Promise<number> {
  const { count: c, error } = await q;
  if (error || c == null) throw new Error(MOVE_CHECK_FAILED);
  return c;
}

export async function oldAccountActivity(userId: string): Promise<OldAccountActivity> {
  const head = { count: "exact" as const, head: true };
  // Audit ML1: the canonical open-swap list (TSD routes, sends, TON, HYPE, wrapped, dex, two-step, relay).
  const { loadOpenSwaps } = await import("@/lib/swap/lanes.server");
  const swaps = await loadOpenSwaps(userId).catch(() => { throw new Error(MOVE_CHECK_FAILED); });
  return {
    swapsRunning: swaps.length,
    tradesSettling: await count(supabaseAdmin.from("trades").select("id", head)
      .or(`maker_id.eq.${userId},taker_id.eq.${userId}`).not("status", "in", notIn(TRADE_DONE))),
    p2pRunning: await count(supabaseAdmin.from("p2p_trades").select("id", head)
      .or(`seller_id.eq.${userId},buyer_id.eq.${userId}`).not("status", "in", notIn(P2P_DONE))),
    loansOpen: await count(supabaseAdmin.from("loans").select("id", head)
      .or(`borrower_id.eq.${userId},lender_id.eq.${userId}`).neq("status", "closed")),
    withdrawalsRunning: await count(supabaseAdmin.from("pocket_withdrawals").select("id", head)
      .eq("user_id", userId).not("status", "in", notIn(WD_DONE))),
  };
}

/** When this wallet's link last moved (the old link is kept, marked "moved"). */
export async function lastMoveAt(identityAddress: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin.from("hme_links").select("revoked_at")
    .eq("identity_address", identityAddress).eq("revoked_by", "moved")
    .order("revoked_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(MOVE_CHECK_FAILED);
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
  const { data: orders } = await supabaseAdmin.from("orders").update({ status: "cancelled", cancel_reason: "link_moved" })
    .eq("user_id", oldUserId).in("status", ["open", "partial"]).select("id");
  if (orders?.length) {
    const { endOrderApprovals } = await import("@/lib/order-approval/order-approval.server");
    await endOrderApprovals(orders.map((o) => o.id), "This wallet's link moved to another Seeds account.");
  }
  await pauseAiBuying(oldUserId);
  return links?.length ?? 0;
}

/** Audit ML4: a plan can't buy from a pocket the account no longer reaches; switch real buying off (plan kept). */
export async function pauseAiBuying(userId: string): Promise<void> {
  await supabaseAdmin.from("ai_plans").update({ execute: false, updated_at: new Date().toISOString() })
    .eq("user_id", userId).eq("status", "locked").eq("execute", true);
}

/** Masked label for a Seeds account, shown to the wallet and signed in Move-To (addendum). */
export async function accountLabelFor(userId: string): Promise<string> {
  const [{ data: u }, { data: prof }] = await Promise.all([
    supabaseAdmin.auth.admin.getUserById(userId),
    supabaseAdmin.from("profiles").select("display_name").eq("id", userId).maybeSingle(),
  ]);
  const { isPlaceholderEmail } = await import("@/lib/key-signin/rules");
  const email = u?.user?.email && !isPlaceholderEmail(u.user.email) ? u.user.email : null;
  const { accountLabel } = await import("./move-link-rules");
  return accountLabel(email, prof?.display_name ?? null);
}

export async function warnMoveBoth(oldUserId: string, newUserId: string) {
  const { warnOwner } = await import("@/lib/approval-pin/method.server");
  await warnOwner(oldUserId, "Your HME Wallet link moved to another Seeds account",
    "Your HME Wallet's link moved to a different Seeds account. This account can no longer trade from that pocket, and its open orders were cancelled and any Seeds AI real buying was switched off. The coins stay in the wallet.");
  await warnOwner(newUserId, "An HME Wallet link moved to this Seeds account",
    "Your HME Wallet's link moved to this Seeds account from another one. It counts as a new link, so the usual wait before withdrawals applies.");
}
