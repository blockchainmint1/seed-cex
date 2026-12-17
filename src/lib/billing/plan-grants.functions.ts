import { createServerFn } from "@tanstack/react-start";
import { requireAdmin } from "../admin-guard";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { GRANT_NOTE_MAX, GRANT_PLANS, grantResultMessage } from "./plan-grants";
import { planById, type PlanId } from "./plans";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function names(actor: string, target: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin.from("profiles").select("id, display_name").in("id", [actor, target]);
  return {
    actorName: data?.find((n) => n.id === actor)?.display_name || "a Seeds admin",
    targetName: data?.find((n) => n.id === target)?.display_name || "This member",
  };
}

/**
 * Admins only: give a member Starter or Pro for free until a date. admin_grant_plan checks every rule in one locked
 * step (caller is an admin, never less than the member already holds) and records it. The member is emailed and the
 * team's Telegram group is told, so a free plan is never given quietly.
 */
export const giveMemberPlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { userId: string; plan: string; until: string; note?: string }) => {
    if (!UUID_RE.test(String(d?.userId ?? ""))) throw new Error("Bad account id");
    if (!GRANT_PLANS.includes(d?.plan as PlanId)) throw new Error("Choose Starter or Pro.");
    const until = new Date(String(d?.until ?? ""));
    if (!Number.isFinite(until.getTime())) throw new Error("Choose an end date.");
    return { userId: d.userId, plan: d.plan as PlanId, until: until.toISOString(), note: String(d?.note ?? "").trim().slice(0, GRANT_NOTE_MAX) };
  })
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: code, error } = await supabaseAdmin.rpc("admin_grant_plan", { _actor: context.userId, _user: data.userId, _plan: data.plan, _until: data.until, _note: data.note });
    if (error) {
      console.error("[plan-grants] admin_grant_plan failed", error.message);
      return { ok: false, message: "Couldn't give the plan. Try again." };
    }
    if (code !== "ok") return { ok: false, message: grantResultMessage(String(code)) };
    const planName = planById(data.plan)?.name ?? data.plan;
    const day = data.until.slice(0, 10);
    const { actorName, targetName } = await names(context.userId, data.userId);
    console.info("[plan-grants] free plan given", { target: data.userId, plan: data.plan, until: data.until, by: context.userId });
    const { emailUser } = await import("../email/send.server");
    await emailUser(data.userId, "account-change", (r) => ({
      name: r.name, thing: "Seeds plan", at: new Date().toISOString(), timezone: r.timezone,
      headline: `You have Seeds ${planName}, free, until ${day}.`,
      changes: [
        `Given by ${actorName} on the Seeds team. Nothing was charged.`,
        data.plan === "pro" ? "You can now post your own offers on the P2P marketplace at seeds.honest.money/p2p/sell." : "See what your plan includes at seeds.honest.money/account/billing.",
        "Seeds never charges automatically. When the free time ends you can keep the plan by paying in Account → Billing, or do nothing and go back to Seeds Free.",
      ],
      ifNotYou: "tell the Seeds team at support@honest.money.",
    })).catch((e: unknown) => console.error("[plan-grants] email failed", e));
    const { tellListingAdmins } = await import("../listing-pay.server");
    await tellListingAdmins(`🎁 <b>Free plan given</b>\n${esc(targetName)} · ${esc(planName)} until ${day}\nBy ${esc(actorName)}${data.note ? `\nWhy: ${esc(data.note)}` : ""}`).catch(() => {});
    return { ok: true, message: `${targetName} has ${planName}, free, until ${day}.` };
  });

/** Admins only: end a free plan early. Refused once a payment has changed the plan; the member goes back to what they had before. */
export const endFreePlan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { userId: string }) => {
    if (!UUID_RE.test(String(d?.userId ?? ""))) throw new Error("Bad account id");
    return { userId: d.userId };
  })
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: code, error } = await supabaseAdmin.rpc("admin_end_plan_grant", { _actor: context.userId, _user: data.userId });
    if (error) {
      console.error("[plan-grants] admin_end_plan_grant failed", error.message);
      return { ok: false, message: "Couldn't end the free plan. Try again." };
    }
    if (code !== "ok") return { ok: false, message: grantResultMessage(String(code)) };
    const { actorName, targetName } = await names(context.userId, data.userId);
    console.info("[plan-grants] free plan ended", { target: data.userId, by: context.userId });
    const { emailUser } = await import("../email/send.server");
    await emailUser(data.userId, "account-change", (r) => ({
      name: r.name, thing: "Seeds plan", at: new Date().toISOString(), timezone: r.timezone,
      headline: "Your free Seeds plan has ended.",
      changes: [
        `Ended by ${actorName} on the Seeds team. Anything you paid for yourself is unchanged.`,
        "P2P offers you posted are hidden while you're not on Seeds Pro; trades already open still finish. You can join a plan any time in Account → Billing.",
      ],
      ifNotYou: "tell the Seeds team at support@honest.money.",
    })).catch((e: unknown) => console.error("[plan-grants] email failed", e));
    const { tellListingAdmins } = await import("../listing-pay.server");
    await tellListingAdmins(`🎁 <b>Free plan ended</b>\n${esc(targetName)}\nBy ${esc(actorName)}`).catch(() => {});
    return { ok: true, message: `${targetName}'s free plan has ended.` };
  });

/**
 * Admins only: give every Honest.Money miner with 100+ MH/s their one free month of Pro (miner-gift.ts). Safe to press
 * again: nobody gets it twice. One call checks one group; the page calls again with `after` until `summary.next` is
 * null, so every member is reached (audit MG1). Each member is emailed; the team group is told when anyone got it.
 */
export const giveMinersFreeMonth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => {
    const after = (d as { after?: unknown } | null | undefined)?.after;
    if (after == null) return { after: null };
    if (typeof after !== "string" || !UUID_RE.test(after)) throw new Error("Bad request");
    return { after };
  })
  .handler(async ({ context, data }) => {
    await requireAdmin(context as never);
    const { runMinerGift } = await import("./miner-gift.server");
    const { minerGiftMessage } = await import("./miner-gift");
    try {
      const s = await runMinerGift({ actorId: context.userId, notify: true, after: data.after });
      if (s.given > 0 || (!data.after && !s.next)) {
        const { actorName } = await names(context.userId, context.userId);
        const { tellListingAdmins } = await import("../listing-pay.server");
        await tellListingAdmins(`🎁 <b>Miner gift</b>\n${esc(minerGiftMessage({ ...s, next: null }))}\nBy ${esc(actorName)}`).catch(() => {});
      }
      return { ok: true as const, summary: s };
    } catch (e) {
      console.error("[miner-gift] run failed", e instanceof Error ? e.message : e);
      return { ok: false as const, message: e instanceof Error ? e.message : "Couldn't finish the miner gift. Run it again; nobody gets it twice." };
    }
  });
