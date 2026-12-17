// Server-only: NectarPay checkout, payment confirmation and renewal reminders for member plans.
// Same shape as listings: the amount comes from plans.ts, every checkout is its own plan_invoices
// row, and a payment counts only after re-reading the invoice from NectarPay's API. The plan is
// extended inside confirm_plan_payment (one database step), so a payment is never counted twice.
import {
  CHECKOUT_MINUTES, type PlanId, type Term, checkoutStillOpen, planById, planInvoicePaid, planMonths, planOrderId, planPrice, canListP2p,
  planRowFromOrderId, purchaseBlock, reminderDue, returnedPlanCheckoutId, termLabel, usd,
} from "./plans";
import { safeOrigin } from "../safe-origin";

const ROW_COLS = "id, user_id, plan, term, amount_usd, ref_code, status, invoice_id, checkout_url, invoice_expires_at, paid_at, period_start, period_end, created_at, updated_at";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The member's stored plan row, or null. */
export async function heldPlan(userId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.from("member_plans").select("plan, term, paid_until").eq("user_id", userId).maybeSingle();
  if (error) throw new Error("Couldn't read your plan.");
  return data;
}

/** Which of these members may have P2P offers posted and shown right now (Seeds Pro, grace days included). */
export async function p2pListers(userIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return new Set();
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.from("member_plans").select("user_id, plan, paid_until").in("user_id", ids);
  if (error) throw new Error("Couldn't check seller plans.");
  return new Set((data ?? []).filter((r) => canListP2p(r)).map((r) => r.user_id));
}

/** Opens (or reuses) a checkout for the signed-in member. The caller has already checked who they are and that sales are open to them. */
export async function openPlanCheckout(userId: string, plan: PlanId, term: Term, origin: string, browserRef?: string | null): Promise<{ checkoutUrl: string }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { createInvoice, nectarpayConfigured } = await import("../nectarpay.server");
  if (!nectarpayConfigured()) throw new Error("Crypto checkout isn't open yet.");
  const def = planById(plan);
  if (!def) throw new Error("That plan doesn't exist.");
  const block = purchaseBlock(await heldPlan(userId), plan);
  if (block) throw new Error(block);

  const { data: open } = await supabaseAdmin.from("plan_invoices").select(ROW_COLS)
    .eq("user_id", userId).eq("plan", plan).eq("term", term).eq("status", "pending").order("created_at", { ascending: false }).limit(1);
  const live = open?.[0];
  if (live?.checkout_url && checkoutStillOpen(live.invoice_expires_at)) return { checkoutUrl: live.checkout_url };

  const { loadRecipient } = await import("../email/send.server");
  const who = await loadRecipient(userId);
  if (!who?.email) throw new Error("Add an email to your account first, so we can send your receipt.");

  const amount = planPrice(plan, term);
  // Affiliate credit (never changes the price): the code the buyer joined Seeds with, else the one this
  // browser arrived with, never their own (planRefCode). Written here only; the browser can't set the column.
  const [{ data: joined }, { data: own }] = await Promise.all([
    supabaseAdmin.from("referrals").select("code").eq("user_id", userId).maybeSingle(),
    supabaseAdmin.from("referral_codes").select("code").eq("user_id", userId).maybeSingle(),
  ]);
  const { planRefCode } = await import("../affiliates");
  const refCode = planRefCode({ browserCode: browserRef, joinedCode: joined?.code ?? null, ownCode: own?.code ?? null });
  // The row comes first: its id is the order id NectarPay reports back, so a payment always finds it.
  const { data: row, error } = await supabaseAdmin.from("plan_invoices").insert({ user_id: userId, plan, term, amount_usd: amount, months: planMonths(term), ref_code: refCode }).select("id").single();
  if (error || !row) throw new Error("Couldn't start the checkout. Try again.");
  const inv = await createInvoice({
    amount, order_id: planOrderId(row.id), description: `Seeds ${def.name} plan — ${termLabel(term)}`,
    redirect_url: `${safeOrigin(origin)}/account/billing?paid=${row.id}`, buyer_email: who.email, expires_in_seconds: CHECKOUT_MINUTES * 60,
  });
  const { error: saveErr } = await supabaseAdmin.from("plan_invoices")
    .update({ invoice_id: inv.id, checkout_url: inv.checkout_url, invoice_expires_at: inv.expires_at, updated_at: new Date().toISOString() })
    .eq("id", row.id).eq("status", "pending");
  if (saveErr) console.error("[plans] couldn't save invoice on its row (order id fallback still works)", row.id, saveErr.message);
  return { checkoutUrl: inv.checkout_url };
}

/** The plan checkout a NectarPay invoice belongs to, or null when it isn't a plan invoice. */
export async function planRowForInvoice(invoiceId: string, type: string, orderHint?: string | null): Promise<string | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin.from("plan_invoices").select("id").eq("invoice_id", invoiceId).maybeSingle();
  if (data) return data.id;
  // Not saved on its row: the notice's own order id is only a hint; trust the one NectarPay's API reports.
  if (type !== "invoice.confirmed" || !planRowFromOrderId(orderHint)) return null;
  const { getInvoice } = await import("../nectarpay.server");
  const id = planRowFromOrderId((await getInvoice(invoiceId)).order_id);
  if (!id) return null;
  const { data: row } = await supabaseAdmin.from("plan_invoices").select("id, invoice_id").eq("id", id).maybeSingle();
  if (!row) return null;
  if (!row.invoice_id) await supabaseAdmin.from("plan_invoices").update({ invoice_id: invoiceId }).eq("id", id).is("invoice_id", null);
  return row.id;
}

export async function processPlanInvoiceEvent(type: string, rowId: string, data: { invoice_id: string; chain?: string | null }): Promise<string> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: row } = await supabaseAdmin.from("plan_invoices").select(ROW_COLS).eq("id", rowId).maybeSingle();
  if (!row) return "ignored";
  const def = planById(row.plan);
  const { tellListingAdmins } = await import("../listing-pay.server");

  if (type === "invoice.underpaid") {
    const { data: moved } = await supabaseAdmin.from("plan_invoices").update({ status: "underpaid", updated_at: new Date().toISOString() })
      .eq("id", row.id).eq("status", "pending").select("id");
    if (moved?.length) await tellListingAdmins(`⚠️ <b>Plan part paid</b>\nA member paid less than ${usd(Number(row.amount_usd))} for ${esc(def?.name ?? row.plan)}. Sort out the rest by hand.`);
    return "underpaid";
  }
  if (type !== "invoice.confirmed") return "noop";

  const { getInvoice } = await import("../nectarpay.server");
  const inv = await getInvoice(data.invoice_id);
  if (!planInvoicePaid(inv, row)) return "unverified";

  const { resolvePaidAsset } = await import("../ignite-asset.server");
  const paidAsset = await resolvePaidAsset(inv.chain ?? data.chain, inv.address).catch(() => null);
  const { data: out, error } = await supabaseAdmin.rpc("confirm_plan_payment", {
    _id: row.id, _invoice: inv.id, _chain: inv.chain ?? data.chain ?? "", _asset: paidAsset ?? "",
  });
  if (error) throw new Error(`plan confirm failed: ${error.message}`);
  const res = (out as { result: string; paid_until: string | null }[] | null)?.[0];
  if (!res || res.result === "noop" || res.result === "missing" || res.result === "mismatch") return res?.result ?? "noop";

  if (res.result === "extra") {
    console.error("[plans] payment for a lower plan while a higher one is active", { row: row.id, invoice: inv.id });
    await tellListingAdmins(`⚠️ <b>Plan payment needs a person</b>\nA member paid ${usd(Number(row.amount_usd))} for ${esc(def?.name ?? row.plan)} while on a higher plan (invoice ${esc(inv.id)}). Nothing was changed; refund it or apply it by hand.`);
    return "extra";
  }

  // confirmed: tell the member and the team once (the database step above can only succeed once).
  const paidUntil = res.paid_until ?? new Date().toISOString();
  const { emailUser } = await import("../email/send.server");
  await emailUser(row.user_id, "plan-receipt", (r) => ({
    name: r.name, planName: def?.name ?? row.plan, term: termLabel(row.term as Term), amount: Number(row.amount_usd), paidUntil, timezone: r.timezone,
  }), { dedupe: `plan:${row.id}` });
  const { notifyUser } = await import("../telegram.server");
  await notifyUser(row.user_id, "notify_p2p", `✅ Your Seeds ${def?.name ?? row.plan} plan is paid until ${paidUntil.slice(0, 10)}. Thank you!`).catch(() => {});
  await tellListingAdmins(`💰 <b>Plan paid</b>\n${esc(def?.name ?? row.plan)} · ${termLabel(row.term as Term)} · ${usd(Number(row.amount_usd))}`);
  try {
    const { data: prof } = await supabaseAdmin.from("profiles").select("hm_member_id").eq("id", row.user_id).maybeSingle();
    const { sendHubEvent } = await import("../hme-hub.server");
    await sendHubEvent({ event: "purchase", member_id: prof?.hm_member_id ?? null, email: null, ref: row.ref_code, metadata: { product: "seeds_plan", plan: row.plan, term: row.term, amount_usd: Number(row.amount_usd) } });
  } catch (e) {
    console.warn("[plans] HME purchase report failed", e instanceof Error ? e.message : e);
  }
  return "confirmed";
}

const lastCheck = new Map<string, number>();
/** Re-checks only the member's named return-from-NectarPay checkout, so a missed notice can't strand a payment. Never throws. */
export async function reconcilePlanPayments(userId: string, rowId: string): Promise<boolean> {
  try {
    const checkoutId = returnedPlanCheckoutId(rowId);
    if (!checkoutId) return false;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const { data: rows } = await supabaseAdmin.from("plan_invoices").select("id, invoice_id")
      .eq("id", checkoutId).eq("user_id", userId).eq("status", "pending").not("invoice_id", "is", null).gte("created_at", since).limit(1);
    let changed = false;
    for (const r of rows ?? []) {
      if (!r.invoice_id) continue;
      if (Date.now() - (lastCheck.get(r.invoice_id) ?? 0) < 8_000) continue;
      lastCheck.set(r.invoice_id, Date.now());
      const { getInvoice } = await import("../nectarpay.server");
      const inv = await getInvoice(r.invoice_id);
      if (!["confirmed", "overpaid"].includes(inv.status)) continue;
      if ((await processPlanInvoiceEvent("invoice.confirmed", r.id, { invoice_id: inv.id, chain: inv.chain })) === "confirmed") changed = true;
    }
    return changed;
  } catch (e) {
    console.warn("[plans] payment re-check failed", e instanceof Error ? e.message : e);
    return false;
  }
}

/** Sends each due renewal reminder once (email, plus Telegram when connected). Run from the minute job, every 15 minutes. */
export async function sendPlanReminders(nowMs = Date.now()): Promise<{ checked: number; sent: number }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const horizon = new Date(nowMs + 5 * 86_400_000).toISOString();
  const { data: rows, error } = await supabaseAdmin.from("member_plans").select("user_id, plan, term, paid_until, reminder_stage")
    .lt("reminder_stage", 4).lte("paid_until", horizon).order("paid_until", { ascending: true }).limit(50);
  if (error) throw new Error(`plan reminders: ${error.message}`);
  let sent = 0;
  for (const row of rows ?? []) {
    const stage = reminderDue(row, nowMs);
    if (!stage) continue;
    const { data: won } = await supabaseAdmin.rpc("claim_plan_reminder", { _user: row.user_id, _paid_until: row.paid_until, _stage: stage });
    if (!won) continue;
    const def = planById(row.plan);
    const { emailUser } = await import("../email/send.server");
    const result = await emailUser(row.user_id, "plan-reminder", (r) => ({
      name: r.name, planName: def?.name ?? row.plan, stage, paidUntil: row.paid_until, timezone: r.timezone,
      monthly: planPrice(row.plan as PlanId, "month"), yearly: planPrice(row.plan as PlanId, "year"),
    }), { dedupe: `plan-reminder:${row.paid_until}:${stage}` });
    if (result === "failed") {
      // Give the stage back so the next run tries again.
      await supabaseAdmin.from("member_plans").update({ reminder_stage: row.reminder_stage }).eq("user_id", row.user_id).eq("paid_until", row.paid_until).eq("reminder_stage", stage);
      continue;
    }
    const line = stage === 4 ? `Your Seeds ${def?.name ?? row.plan} plan is paused.` : stage === 3 ? `Your Seeds ${def?.name ?? row.plan} plan is due today.` : `Your Seeds ${def?.name ?? row.plan} plan renews on ${row.paid_until.slice(0, 10)}.`;
    const { notifyUser } = await import("../telegram.server");
    await notifyUser(row.user_id, "notify_p2p", `🔔 ${line} Renew at seeds.honest.money/account/billing`).catch(() => {});
    sent++;
  }
  return { checked: rows?.length ?? 0, sent };
}
