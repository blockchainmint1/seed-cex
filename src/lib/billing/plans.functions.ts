import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { PLAN_IDS, TERMS, returnedPlanCheckoutId, type PlanId, type Term } from "./plans";

/** Signed-in: my plan, my plan payments, whether I can buy today, and my class seats. */
export const getMyBilling = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { paid?: string | null } | undefined) => ({ paid: returnedPlanCheckoutId(d?.paid) }))
  .handler(async ({ data, context }) => {
    const { heldPlan, reconcilePlanPayments } = await import("./plans.server");
    const { planSaleStage, planState } = await import("./plans");
    // MP1: an ordinary Billing visit is a database read only. Only NectarPay's return link names a checkout to re-check.
    if (data.paid) await reconcilePlanPayments(context.userId, data.paid);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { hasTesterRole } = await import("../admin-guard");
    const { myMinerMonthStatus } = await import("./miner-gift.server");
    const [held, { data: invoices }, tester, { data: seats }, minerMonth] = await Promise.all([
      heldPlan(context.userId),
      supabaseAdmin.from("plan_invoices").select("id, plan, term, amount_usd, status, paid_at, period_start, period_end, created_at")
        .eq("user_id", context.userId).in("status", ["paid", "underpaid", "extra"]).order("created_at", { ascending: false }).limit(24),
      hasTesterRole(context).catch(() => false),
      supabaseAdmin.from("ignite_registrations").select("class_id, status").eq("user_id", context.userId).eq("status", "confirmed"),
      myMinerMonthStatus(context.userId),
    ]);
    const classIds = (seats ?? []).map((s) => s.class_id).filter((x): x is string => !!x);
    const { data: classes } = classIds.length
      ? await supabaseAdmin.from("ignite_classes").select("slug, name").in("id", classIds).neq("status", "draft")
      : { data: [] as { slug: string; name: string }[] };
    return {
      minerMonth,
      plan: held ? { plan: held.plan, term: held.term, paidUntil: held.paid_until, state: planState(held) } : null,
      canBuy: { starter: planSaleStage("starter") === "everyone" || tester, pro: planSaleStage("pro") === "everyone" || tester },
      invoices: (invoices ?? []).map((i) => ({
        id: i.id, plan: i.plan, term: i.term, amount: Number(i.amount_usd), status: i.status, paidAt: i.paid_at, periodStart: i.period_start, periodEnd: i.period_end,
      })),
      seats: (classes ?? []).map((c) => ({ slug: c.slug, name: c.name })),
    };
  });

/** Signed-in: open a NectarPay checkout for a plan. The price is set on the server. */
export const startPlanCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { plan: string; term: string; origin: string; ref?: string | null }) => {
    if (!PLAN_IDS.includes(d?.plan as PlanId)) throw new Error("That plan doesn't exist.");
    if (!TERMS.includes(d?.term as Term)) throw new Error("Choose monthly or yearly.");
    return { plan: d.plan as PlanId, term: d.term as Term, origin: String(d.origin ?? "").slice(0, 200), ref: typeof d.ref === "string" ? d.ref.slice(0, 64) : null };
  })
  .handler(async ({ data, context }) => {
    const { planSaleStage } = await import("./plans");
    if (planSaleStage(data.plan) !== "everyone") {
      const { hasTesterRole } = await import("../admin-guard");
      if (!(await hasTesterRole(context))) throw new Error("This plan opens soon. We'll announce it on Seeds.");
    }
    const { openPlanCheckout } = await import("./plans.server");
    return openPlanCheckout(context.userId, data.plan, data.term, data.origin, data.ref);
  });

/** Member-owned activation; no user id, hash total or duration comes from the browser. */
export const startMinerMonth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    // Audit MM1: each press asks Honest.Money once, so presses are limited per connection.
    await (await import("../ip-rate.server")).requireIpAllowance("miner-month", 5);
    const { startMyMinerMonth } = await import("./miner-gift.server");
    return startMyMinerMonth(context.userId);
  });
