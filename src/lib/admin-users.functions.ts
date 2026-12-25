import { createServerFn } from "@tanstack/react-start";
import { requireAdmin } from "./admin-guard";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AdminUserRow = {
  id: string;
  name: string;
  email: string | null;
  hmMemberId: string | null;
  hmStatus: string;
  isAdmin: boolean;
  adminSince: string | null;
  /** In the early-access group, database role "beta" (admins always count too). */
  isBeta: boolean;
  createdAt: string;
  lastSignInAt: string | null;
  /** How they signed up: hme, coin, evm or sol. */
  signup: string;
  /** Plan whose features are on right now ("starter" | "pro"), else null (Seeds Free). */
  plan: string | null;
  planUntil: string | null;
  /** True while that plan is exactly a free one given by the team (no payment since). */
  planFree: boolean;
};

export type PlanGrantEvent = { at: string; action: "grant" | "end"; plan: string; until: string; note: string | null; targetName: string; actorName: string };

export type AdminRoleEvent = { at: string; action: "grant" | "revoke"; role: "admin" | "beta"; targetName: string; actorName: string };

/** Everyone who has signed in to Seeds, who's an admin, and the last 50 admin changes. Admins only. */
export const listAdminUsers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { isPlaceholderEmail } = await import("./key-signin/rules");
    const { activePlan } = await import("./billing/plans");
    const { isFreePlan } = await import("./billing/plan-grants");

    const authUsers: { id: string; email: string | null; lastSignInAt: string | null }[] = [];
    for (let page = 1; page <= 20; page++) {
      const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw new Error("Couldn't load accounts.");
      for (const u of data.users) authUsers.push({ id: u.id, email: u.email ?? null, lastSignInAt: u.last_sign_in_at ?? null });
      if (data.users.length < 1000) break;
    }
    const [{ data: profiles }, { data: roles }, { data: events }, { data: betas }, { data: plans }, { data: grants }] = await Promise.all([
      supabaseAdmin.from("profiles").select("id, display_name, hm_member_id, hm_status, created_at, identity_kind"),
      supabaseAdmin.from("user_roles").select("user_id, created_at").eq("role", "admin"),
      supabaseAdmin.from("admin_role_events").select("target_id, actor_id, action, role, created_at").order("created_at", { ascending: false }).limit(50),
      supabaseAdmin.from("user_roles").select("user_id").eq("role", "beta"),
      supabaseAdmin.from("member_plans").select("user_id, plan, paid_until").gt("paid_until", new Date(Date.now() - 4 * 86_400_000).toISOString()),
      supabaseAdmin.from("plan_grant_events").select("user_id, actor_id, action, plan, paid_until, note, created_at").order("created_at", { ascending: false }).order("id", { ascending: false }).limit(500),
    ]);
    const planBy = new Map((plans ?? []).map((r) => [r.user_id, r]));
    // Newest first, so the first event seen for a member is their latest.
    const lastGrant = new Map<string, { action: string; plan: string; paid_until: string }>();
    for (const g of grants ?? []) if (!lastGrant.has(g.user_id)) lastGrant.set(g.user_id, g);
    const betaIds = new Set((betas ?? []).map((b) => b.user_id));
    const authById = new Map(authUsers.map((u) => [u.id, u]));
    const adminSince = new Map((roles ?? []).map((r) => [r.user_id, r.created_at]));
    const users: AdminUserRow[] = (profiles ?? []).map((p) => ({
      id: p.id,
      name: p.display_name || authById.get(p.id)?.email?.split("@")[0] || "Unnamed",
      email: isPlaceholderEmail(authById.get(p.id)?.email) ? null : authById.get(p.id)?.email ?? null,
      signup: p.identity_kind ?? "hme",
      hmMemberId: p.hm_member_id,
      hmStatus: p.hm_status,
      isAdmin: adminSince.has(p.id),
      adminSince: adminSince.get(p.id) ?? null,
      isBeta: betaIds.has(p.id),
      createdAt: p.created_at,
      lastSignInAt: authById.get(p.id)?.lastSignInAt ?? null,
      plan: activePlan(planBy.get(p.id))?.id ?? null,
      planUntil: activePlan(planBy.get(p.id)) ? planBy.get(p.id)!.paid_until : null,
      planFree: isFreePlan(planBy.get(p.id), lastGrant.get(p.id)),
    })).sort((a, b) => Number(b.isAdmin) - Number(a.isAdmin) || a.name.localeCompare(b.name));
    const nameOf = (id: string) => users.find((u) => u.id === id)?.name ?? "Deleted account";
    const history: AdminRoleEvent[] = (events ?? []).map((e) => ({
      at: e.created_at, action: e.action as "grant" | "revoke", role: (String(e.role ?? "admin") === "beta" ? "beta" : "admin") as "admin" | "beta", targetName: nameOf(e.target_id), actorName: nameOf(e.actor_id),
    }));
    const planHistory: PlanGrantEvent[] = (grants ?? []).slice(0, 50).map((g) => ({
      at: g.created_at, action: g.action as "grant" | "end", plan: g.plan, until: g.paid_until, note: g.note, targetName: nameOf(g.user_id), actorName: nameOf(g.actor_id),
    }));
    return { me: context.userId, adminCount: adminSince.size, betaCount: betaIds.size, users, history, planHistory };
  });

/**
 * Give or remove admin access. The database function checks every rule in one
 * locked step (caller is admin, new admin has an HME membership, no removing
 * yourself or the last admin) and records the change. The person and the other
 * admins are emailed; email never blocks the change.
 */
export const setAdminAccess = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { userId: string; grant: boolean }) => {
    if (!UUID_RE.test(String(d?.userId ?? ""))) throw new Error("Bad account id");
    return { userId: d.userId, grant: d.grant === true };
  })
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { adminResultMessage } = await import("./admin-users-rules");
    const { data: code, error } = await supabaseAdmin.rpc("set_admin_role", { _actor: context.userId, _target: data.userId, _grant: data.grant });
    if (error) {
      console.error("[admin-users] set_admin_role failed", error);
      return { ok: false, message: "Couldn't change admin access. Try again." };
    }
    if (code !== "ok") return { ok: false, message: adminResultMessage(String(code)) };
    console.info("[admin-users] admin access changed", { target: data.userId, grant: data.grant, by: context.userId });

    const { emailUser } = await import("./email/send.server");
    const { data: names } = await supabaseAdmin.from("profiles").select("id, display_name").in("id", [context.userId, data.userId]);
    const actorName = names?.find((n) => n.id === context.userId)?.display_name || "another admin";
    const targetName = names?.find((n) => n.id === data.userId)?.display_name || "A member";
    const at = new Date().toISOString();
    await emailUser(data.userId, "account-change", (r) => ({
      name: r.name, thing: "Seeds admin access", at, timezone: r.timezone,
      headline: data.grant ? "You now have Seeds admin access." : "Your Seeds admin access was removed.",
      changes: [data.grant
        ? `Given by ${actorName}. You can now open the admin console at seeds.honest.money/admin.`
        : `Removed by ${actorName}. You can no longer open the admin console.`],
      ifNotYou: "tell the Seeds team at support@honest.money.",
    }));
    if (data.grant) {
      // Every other admin hears about a new admin, so nobody can be added quietly.
      const { data: others } = await supabaseAdmin.from("user_roles").select("user_id").eq("role", "admin");
      for (const o of others ?? []) {
        if (o.user_id === data.userId || o.user_id === context.userId) continue;
        await emailUser(o.user_id, "account-change", (r) => ({
          name: r.name, thing: "Seeds admin team", at, timezone: r.timezone,
          headline: `${targetName} was given Seeds admin access.`,
          changes: [`Given by ${actorName}.`],
          ifNotYou: "if nobody on the team expected this, remove their access at seeds.honest.money/admin/users and contact support@honest.money.",
        }));
      }
    }
    return { ok: true, message: data.grant ? `${targetName} now has admin access.` : `${targetName} no longer has admin access.` };
  });

const BETA_MESSAGES: Record<string, string> = {
  not_admin: "Only admins can change the early-access group.",
  no_hme: "This person needs an Honest.Money membership first.",
  unchanged: "Nothing to change.",
};

/**
 * Add or remove a member from the early-access group, database role "beta" (Bobby, Nov 19 2026). The group gets the
 * pilot features (swaps, TSD swaps, Seeds AI real buying, PulseChain withdrawals) with no Seeds
 * limits. Admins always count. Logged in admin_role_events; the member is emailed.
 */
export const setBetaAccess = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { userId: string; grant: boolean }) => {
    if (!UUID_RE.test(String(d?.userId ?? ""))) throw new Error("Bad account id");
    return { userId: d.userId, grant: d.grant === true };
  })
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: code, error } = await supabaseAdmin.rpc("set_beta_role", { _actor: context.userId, _target: data.userId, _grant: data.grant });
    if (error) {
      console.error("[admin-users] set_beta_role failed", error);
      return { ok: false, message: "Couldn't change early access. Try again." };
    }
    if (code !== "ok") return { ok: false, message: BETA_MESSAGES[String(code)] ?? "Couldn't change early access." };
    const { emailAccountNotice } = await import("./email/send.server");
    const { data: names } = await supabaseAdmin.from("profiles").select("id, display_name").in("id", [context.userId, data.userId]);
    const actorName = names?.find((n) => n.id === context.userId)?.display_name || "a Seeds admin";
    const targetName = names?.find((n) => n.id === data.userId)?.display_name || "This member";
    await emailAccountNotice(data.userId, {
      eyebrow: "Account update",
      headline: data.grant ? "Your Seeds account now has early access" : "Your Seeds account no longer has early access",
      intro: "The Seeds team changed a setting on your account.",
      rows: [["What changed", data.grant
        ? `Added by ${actorName}. Your account has no Seeds swap or withdrawal limits and no withdrawal wait, and you can send feedback from any page. Real coins move, so start small.`
        : `Removed by ${actorName}. The standard Seeds swap and withdrawal limits and the withdrawal wait apply to your account again.`]],
      ifNotYouLead: "If you think this is a mistake: ",
      ifNotYou: "tell the Seeds team at support@honest.money.",
    }).catch((e: unknown) => console.error("[admin-users] early-access email failed", e));
    return { ok: true, message: data.grant ? `${targetName} now has early access.` : `${targetName} no longer has early access.` };
  });
