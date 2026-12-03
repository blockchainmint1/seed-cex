// Member closes their own Seeds account (rules.ts). Wallet and coins are never touched.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { freshTwoFactor, type SessionClaims } from "@/lib/two-factor";
import { closeBlockProblem, closedEmail, phraseOk } from "./rules";

const DETAILS = (userId: string) => `close-account|${userId}`;

function codeSecret(): string {
  const s = process.env.EMAIL_LINK_SECRET;
  if (!s) throw new Error("Seeds can't send codes right now. Try again later.");
  return `close-account-code|${s}`;
}

/** Step 1: email a code that only closes this account. */
export async function sendCloseCode(userId: string) {
  const { loadRecipient, deliver } = await import("@/lib/email/send.server");
  const { newEmailCode, detailsDigest, codeDigest, maskEmail } = await import("@/lib/withdraw/rules");
  const r = await loadRecipient(userId);
  if (!r) throw new Error("Add and confirm an email address in Account → Profile first. Closing needs an email code.");
  const { count } = await supabaseAdmin.from("withdrawal_email_codes").select("id", { count: "exact", head: true })
    .eq("user_id", userId).gt("created_at", new Date(Date.now() - 3_600_000).toISOString());
  if ((count ?? 0) >= 5) throw new Error("Too many codes in the last hour. Wait a little and try again.");
  const secret = codeSecret();
  const code = newEmailCode();
  const { error } = await supabaseAdmin.from("withdrawal_email_codes").insert({
    user_id: userId, details: await detailsDigest(secret, DETAILS(userId)), code_digest: await codeDigest(secret, DETAILS(userId), code),
    expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
  });
  if (error) throw new Error("Couldn't set up a code. Try again.");
  await deliver(r.email, "close-account-code", { name: r.name, code, minutes: 10 });
  return { sentTo: maskEmail(r.email) };
}

/** Final step, also the retry path: ban sign-in, free the old email and sign out every device. Audit CA1. */
async function lockOut(userId: string, bearer: string | null) {
  const { error: ue } = await supabaseAdmin.auth.admin.updateUserById(userId, {
    email: closedEmail(userId), email_confirm: true, ban_duration: "876000h",
  });
  if (ue) {
    console.error("close account: auth update failed", userId, ue.message);
    throw new Error("Your account is closed, but Seeds couldn't finish locking sign-in. Press Close account again to finish.");
  }
  if (bearer) await supabaseAdmin.auth.admin.signOut(bearer, "global").catch(() => undefined);
}

/** Step 2: phrase + email code + fresh 2FA, nothing running, then close. */
export async function closeAccount(userId: string, input: { phrase: string; emailCode: string }, claims: SessionClaims | null, bearer: string | null = null) {
  if (!phraseOk(input.phrase)) throw new Error("Type CLOSE MY ACCOUNT exactly.");
  // Retry after a half-finished close: the close was already authorised, only the lock-out remains.
  const { data: done } = await supabaseAdmin.from("closed_accounts").select("user_id").eq("user_id", userId).maybeSingle();
  const { data: pc } = await supabaseAdmin.from("profiles").select("closed_at").eq("id", userId).maybeSingle();
  if (done && pc?.closed_at) { await lockOut(userId, bearer); return { revoked: 0, cancelledOrders: 0 }; }

  const { hasTwoFactor } = await import("@/lib/two-factor.server");
  if (!(await hasTwoFactor(userId))) throw new Error("Turn on two-factor sign-in above first. Closing needs your authenticator code.");
  if (!freshTwoFactor(claims, Math.floor(Date.now() / 1000))) throw new Error("Enter the 6-digit code from your authenticator app.");

  const { oldAccountActivity } = await import("@/lib/move-link.server");
  const block = closeBlockProblem(await oldAccountActivity(userId));
  if (block) throw new Error(block);

  const { cleanEmailCode, detailsDigest, codeDigest, emailCodeProblem } = await import("@/lib/withdraw/rules");
  const code = cleanEmailCode(input.emailCode);
  if (!code) throw new Error("Enter the 6-digit code from the Seeds email.");
  const secret = codeSecret();
  const { data: used, error: ce } = await supabaseAdmin.rpc("use_withdrawal_email_code", {
    _user_id: userId, _details: await detailsDigest(secret, DETAILS(userId)), _code_digest: await codeDigest(secret, DETAILS(userId), code),
  });
  if (ce) throw new Error("Couldn't check the email code. Try again.");
  const codeProblem = emailCodeProblem(String(used));
  if (codeProblem) throw new Error(codeProblem);

  const [{ data: prof }, { data: u }] = await Promise.all([
    supabaseAdmin.from("profiles").select("hm_member_id, identity_kind, identity_address").eq("id", userId).maybeSingle(),
    supabaseAdmin.auth.admin.getUserById(userId),
  ]);
  const email = u?.user?.email ?? null;

  // 1. Audit CA2: write the closing record first (upsert keeps a retry safe).
  const { error: re } = await supabaseAdmin.from("closed_accounts").upsert({
    user_id: userId, hm_member_id: prof?.hm_member_id ?? null, identity_kind: prof?.identity_kind ?? null,
    identity_address: prof?.identity_address ?? null, email,
  }, { onConflict: "user_id" });
  if (re) throw new Error("Couldn't save the closing record. Nothing was closed. Try again.");

  // 2. Cancel open orders (they'd trade from a pocket Seeds can no longer reach).
  const { data: orders, error: oe } = await supabaseAdmin.from("orders").update({ status: "cancelled", cancel_reason: "account_closed" })
    .eq("user_id", userId).in("status", ["open", "partial"]).select("id");
  if (oe) throw new Error("Couldn't cancel your open orders. Try again to finish closing.");
  if (orders?.length) {
    const { endOrderApprovals } = await import("@/lib/order-approval/order-approval.server");
    await endOrderApprovals(orders.map((o) => o.id), "This Seeds account was closed.").catch(() => undefined);
  }
  // 3. Audit CA3: switch off P2P ads so no buyer opens a deal that can't finish.
  const { error: ae } = await supabaseAdmin.from("p2p_offers").update({ active: false }).eq("seller_id", userId).eq("active", true);
  if (ae) throw new Error("Couldn't pause your P2P ads. Try again to finish closing.");
  // 4. Revoke every wallet link and delete Seeds' copy of the private key (emails recovery paths first).
  const { revokeActiveHmeLinks } = await import("@/lib/hme-link-revoke.server");
  const { revoked } = await revokeActiveHmeLinks(userId, "seeds");
  // Belt and braces: no key copy may survive on any link, request or old wallet record.
  const wipes = await Promise.all([
    supabaseAdmin.from("hme_links").update({ key_ciphertext: null }).eq("user_id", userId).not("key_ciphertext", "is", null),
    supabaseAdmin.from("hme_link_requests").update({ recipient_priv_ciphertext: "" }).eq("user_id", userId),
    supabaseAdmin.from("wallet_delegations").update({ key_ciphertext: "", revoked_at: new Date().toISOString() }).eq("user_id", userId),
  ]);
  if (wipes.some((w) => w.error)) throw new Error("Couldn't finish removing Seeds' key copies. Try again to finish closing.");
  await supabaseAdmin.from("api_keys").delete().eq("user_id", userId);
  await supabaseAdmin.from("closed_accounts").update({ revoked_links: revoked, cancelled_orders: orders?.length ?? 0 }).eq("user_id", userId);

  // 5. Mark closed and free the identities so the member can start over.
  const { error: pe } = await supabaseAdmin.from("profiles").update({
    closed_at: new Date().toISOString(), hm_member_id: null, identity_address: null, hm_status: "closed",
    telegram_chat_id: null, telegram_verified: false, telegram_code: null,
    notify_login: false, notify_deposit: false, notify_order_filled: false, notify_p2p: false, notify_settlement: false,
    notify_settlement_failed: false, notify_weekly_digest: false, notify_auth_expiring: false,
    email_trade_confirmations: false, email_weekly_update: false, display_name: "Closed account",
  }).eq("id", userId);
  if (pe) throw new Error("Couldn't finish closing. Your wallet links are already revoked; try again.");

  // 6. Audit CA2: PIN and 2FA go last, so every earlier failure can be retried with them.
  await supabaseAdmin.from("approval_pins").delete().eq("user_id", userId);
  const { removeAllFactors } = await import("@/lib/two-factor.server");
  await removeAllFactors(userId).catch(() => 0);
  await supabaseAdmin.from("profiles").update({ two_factor_on: false }).eq("id", userId);

  // 7. Lock sign-in for good and sign out every device; a failure here is retryable (path above).
  await lockOut(userId, bearer);
  if (email) {
    const { deliver } = await import("@/lib/email/send.server");
    await deliver(email, "account-change", {
      name: "there", thing: "Seeds account", headline: "Your Seeds account is closed",
      changes: [
        `Closed ${new Date().toUTCString()}.`,
        "Seeds deleted its copy of your trading key and can no longer move anything in your wallet.",
        "Your coins stay in your wallet. You can sign in again any time to start a new Seeds account.",
      ],
      at: new Date().toISOString(), timezone: "UTC",
    }).catch(() => undefined);
  }
  return { revoked, cancelledOrders: orders?.length ?? 0 };
}
