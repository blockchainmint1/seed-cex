import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { memberLimits, overrideMessage, tiersProblem, type WithdrawHistory, type WithdrawTier } from "./withdraw-limits";
import { requireAdmin } from "./admin-guard";

export type LimitMemberRow = {
  id: string;
  name: string;
  hmMemberId: string | null;
  history: WithdrawHistory;
  level: number;
  levelName: string;
  source: "earned" | "admin";
  frozen: boolean;
  note: string | null;
  perWithdrawalUsd: number;
  dailyUsd: number;
  /** Admin-set level they can't use until they turn on two-factor. */
  waitingOnTwoFactor: string | null;
};
export type LimitEvent = { at: string; action: "tiers" | "set" | "clear" | "reset_2fa"; actorName: string; targetName: string | null; text: string; note: string | null };

/** Withdrawal levels, every member's level and why, and the last 50 changes. Admins only. */
export const getWithdrawalSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadTiers, loadAllHistories } = await import("./withdraw-limits.server");
    const { MAX_WAITING, WITHDRAW_PILOT_TESTERS_ONLY } = await import("./withdraw/rules");
    const [tiers, histories, { data: profiles }, { data: overrides }, { data: events }] = await Promise.all([
      loadTiers(),
      loadAllHistories(),
      supabaseAdmin.from("profiles").select("id, display_name, hm_member_id"),
      supabaseAdmin.from("withdrawal_limit_overrides").select("user_id, tier_level, frozen, note"),
      supabaseAdmin.from("withdrawal_limit_events").select("actor_id, target_id, action, detail, created_at").order("created_at", { ascending: false }).limit(50),
    ]);
    const ov = new Map((overrides ?? []).map((o) => [o.user_id, { tierLevel: o.tier_level, frozen: o.frozen, note: o.note }]));
    const names = new Map((profiles ?? []).map((p) => [p.id, p.display_name || "Unnamed"]));
    const members: LimitMemberRow[] = [];
    for (const p of profiles ?? []) {
      const history = histories.get(p.id) ?? { accountDays: 0, withdrawals: 0, withdrawnUsd: 0, trades: 0, twoFactor: false };
      const l = memberLimits(tiers, history, ov.get(p.id) ?? null);
      if (!l) continue;
      members.push({
        id: p.id, name: names.get(p.id)!, hmMemberId: p.hm_member_id, history,
        level: l.tier.level, levelName: l.tier.name, source: l.source, frozen: l.frozen, note: l.note,
        perWithdrawalUsd: l.perWithdrawalUsd, dailyUsd: l.dailyUsd, waitingOnTwoFactor: l.waitingOnTwoFactor?.name ?? null,
      });
    }
    const levelName = (n: unknown) => tiers.find((t) => t.level === n)?.name ?? `level ${n}`;
    const history: LimitEvent[] = (events ?? []).map((e) => {
      const d = (e.detail ?? {}) as { tier?: number | null; frozen?: boolean; note?: string };
      const text = e.action === "tiers" ? "changed the withdrawal levels"
        : e.action === "reset_2fa" ? "reset two-factor sign-in for"
        : e.action === "clear" ? "switched back to automatic levels for"
        : [d.frozen ? "paused withdrawals for" : null, d.tier != null ? `set ${levelName(d.tier)} for` : null].filter(Boolean).join(" and ");
      return {
        at: e.created_at, action: e.action as LimitEvent["action"], text, note: e.action === "tiers" ? null : d.note || null,
        actorName: names.get(e.actor_id) ?? "Deleted account", targetName: e.target_id ? names.get(e.target_id) ?? "Deleted account" : null,
      };
    });
    const { freshTwoFactor } = await import("./two-factor");
    const me = members.find((m) => m.id === context.userId);
    return {
      me: context.userId, meTwoFactor: Boolean(me?.history.twoFactor), meCodeFresh: freshTwoFactor(context.claims as never, Math.floor(Date.now() / 1000)),
      tiers, members, history, pilotAdminOnly: WITHDRAW_PILOT_TESTERS_ONLY, maxWaiting: MAX_WAITING };
  });

const tierSchema = z.object({
  level: z.number().int().min(1).max(6),
  name: z.string().trim().min(1).max(40),
  perWithdrawalUsd: z.number().finite(),
  dailyUsd: z.number().finite(),
  holdHours: z.number().int(),
  minAccountDays: z.number().int().min(0),
  minWithdrawals: z.number().int().min(0),
  minWithdrawnUsd: z.number().finite().min(0),
  minTrades: z.number().int().min(0),
  requires2fa: z.boolean(),
});

/** Replace all withdrawal levels. Checked here and again inside the database, and logged. */
export const saveWithdrawalTiers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ tiers: z.array(tierSchema).min(1).max(6) }).parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const tiers = data.tiers as WithdrawTier[];
    const why = tiersProblem(tiers);
    if (why) throw new Error(why);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const rows = tiers.map((t) => ({
      level: t.level, name: t.name.trim(), per_withdrawal_usd: t.perWithdrawalUsd, daily_usd: t.dailyUsd, hold_hours: t.holdHours,
      min_account_days: t.minAccountDays, min_withdrawals: t.minWithdrawals, min_withdrawn_usd: t.minWithdrawnUsd, min_trades: t.minTrades,
      requires_2fa: t.requires2fa,
    }));
    const { data: code, error } = await supabaseAdmin.rpc("save_withdrawal_tiers", { _actor: context.userId, _tiers: rows });
    if (error) throw new Error(error.message.replace(/^.*?ERROR:\s*/i, "") || "Couldn't save the levels.");
    if (code !== "ok") throw new Error(overrideMessage(String(code)));
    return { ok: true };
  });

/**
 * Put one member on a set level and/or pause their withdrawals (with a note), or
 * hand them back to automatic levels. The database checks the rules (caller is
 * admin, not changing their own limits) and logs it; the member is emailed.
 */
export const setWithdrawalOverride = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    userId: z.string().uuid(),
    clear: z.boolean(),
    level: z.number().int().min(1).max(6).nullable(),
    frozen: z.boolean(),
    note: z.string().trim().max(300),
  }).parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: code, error } = await supabaseAdmin.rpc("set_withdrawal_override", {
      _actor: context.userId, _target: data.userId, _tier: data.level as number, _frozen: data.frozen, _note: data.note, _clear: data.clear,
    });
    if (error) throw new Error("Couldn't save. Nothing was changed.");
    if (code !== "ok") throw new Error(overrideMessage(String(code)));
    try {
      const { limitsFor } = await import("./withdraw-limits.server");
      const { emailAccountNotice } = await import("./email/send.server");
      const l = await limitsFor(data.userId);
      const lines = l.frozen
        ? ["The Seeds team paused withdrawals on your account", "Anything already waiting won't be sent while paused"]
        : l.tester
          ? [`Your withdrawal level is now ${l.tier.name}`, "As a beta tester you have no Seeds withdrawal limit and no wait"]
          : [`Your withdrawal level is now ${l.tier.name}`, `Up to $${l.perWithdrawalUsd.toLocaleString("en-US")} per withdrawal and $${l.dailyUsd.toLocaleString("en-US")} a day`, `Seeds waits ${l.holdHours} hours before sending`];
      void emailAccountNotice(data.userId, {
        eyebrow: "Withdrawal limits", headline: l.frozen ? "The Seeds team paused withdrawals on your account" : "The Seeds team changed your withdrawal limits",
        intro: "The Seeds team made this change. You did not need to do anything.",
        rows: lines.map((x, i): [string, string] => [i === 0 ? "What changed" : "", x]),
        ifNotYouLead: "If you didn't expect this: ", ifNotYou: "contact support@honest.money.",
        cta: { href: "https://seeds.honest.money/account/balances", label: "Open your balances" },
      });
    } catch (e) {
      console.error("withdrawal limit email failed", e);
    }
    return { ok: true };
  });

/**
 * Remove a member's authenticator after an admin has checked it's really them
 * (lost phone). The admin must not be the member, must have entered their own
 * authenticator code in the last 10 minutes, and must leave a note. Logged and
 * emailed; the member's level drops until they set two-factor up again.
 */
export const resetMemberTwoFactor = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ userId: z.string().uuid(), note: z.string().trim().max(300) }).parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const { freshTwoFactor, resetProblem } = await import("./two-factor");
    const { hasTwoFactor, removeAllFactors } = await import("./two-factor.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: target } = await supabaseAdmin.from("profiles").select("id").eq("id", data.userId).maybeSingle();
    if (!target) throw new Error("That account doesn't exist.");
    const why = resetProblem({
      actorId: context.userId, targetId: data.userId, note: data.note,
      actorFresh: freshTwoFactor(context.claims as never, Math.floor(Date.now() / 1000)),
      targetOn: await hasTwoFactor(data.userId),
    });
    if (why) throw new Error(why);
    const removed = await removeAllFactors(data.userId);
    await supabaseAdmin.from("profiles").update({ two_factor_on: false }).eq("id", data.userId);
    await supabaseAdmin.from("withdrawal_limit_events").insert({
      actor_id: context.userId, target_id: data.userId, action: "reset_2fa", detail: { note: data.note.trim(), removed },
    });
    try {
      const { emailAccountNotice } = await import("./email/send.server");
      void emailAccountNotice(data.userId, {
        eyebrow: "Two-factor sign-in", headline: "The Seeds team removed the authenticator from your account", intro: "This was done by the Seeds team after a request to reset two-factor sign-in.",
        rows: [["What changed", "Your authenticator app no longer works for this account"], ["Next step", "Set it up again in Account → Security to get your withdrawal level back"]],
        ifNotYouLead: "If you didn't ask for this: ", ifNotYou: "contact support@honest.money right away.",
      });
    } catch (e) {
      console.error("two-factor reset email failed", e);
    }
    return { ok: true };
  });

export type GasTopUpRow = { to: string; eth: number; usd: number; status: string; txid: string | null; at: string };
export type GasWalletStatus = {
  configured: boolean;
  address: string | null;
  balanceEth: number | null;
  balanceUsd: number | null;
  perRouteUsd: number;
  dailyUsd: number;
  recent: GasTopUpRow[];
};

/**
 * Seeds' Ethereum gas wallet: the address to fund, what is left in it, and what it has paid for.
 * Admins only. When it is not set up, every member's own pocket pays its own Ethereum fee.
 */
export const getGasWalletStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context as never);
    const { gasWalletAddress, gasWalletConfigured, ethPriceUsd } = await import("./xchain/gas.server");
    const { GAS_LIMITS } = await import("./xchain/tsd-route");
    const configured = await gasWalletConfigured();
    const address = configured ? await gasWalletAddress() : null;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const [balHex, priceUsd, { data: rows }] = await Promise.all([
      address
        ? import("@/lib/evm.server").then((m) => m.evmRpc<string>("ethereum", "eth_getBalance", [address, "latest"]))
        : Promise.resolve(null),
      ethPriceUsd(),
      supabaseAdmin.from("gas_topups").select("to_address, wei, usd, status, txid, created_at").order("created_at", { ascending: false }).limit(10),
    ]);
    const balanceEth = balHex ? Number(BigInt(balHex)) / 1e18 : null;
    return {
      configured,
      address,
      balanceEth,
      balanceUsd: balanceEth != null && priceUsd != null ? balanceEth * priceUsd : null,
      perRouteUsd: GAS_LIMITS.perRouteUsd,
      dailyUsd: GAS_LIMITS.dailyUsd,
      recent: (rows ?? []).map((r) => ({ to: r.to_address, eth: Number(r.wei) / 1e18, usd: Number(r.usd), status: r.status, txid: r.txid, at: r.created_at })),
    } satisfies GasWalletStatus;
  });

export type PocketKeyProtection = {
  /** New keys are sealed with AWS KMS. */
  kmsConfigured: boolean;
  /** Half set up: the key id is there but the AWS login settings aren't, so new links are refused. */
  kmsIncomplete: boolean;
  /** Active links holding a stored key, by lock type. */
  kmsLocked: number;
  oldLocked: number;
  /** The old single password is still in settings. */
  oldPasswordPresent: boolean;
  /** Still-usable short-lived values (link requests, held replacements, old delegations) on the old password. */
  oldTemp: number;
  /** Nothing usable needs the old password any more: it can be deleted from settings. */
  safeToRetire: boolean;
};

/** How members' stored 1106 pocket keys are locked. Counts only; never key material. Admins only. */
export const getPocketKeyProtection = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context as never);
    const { pocketKmsState, legacyPasswordPresent } = await import("./delegation.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const now = new Date().toISOString();
    const head = { count: "exact" as const, head: true };
    const base = () => supabaseAdmin.from("hme_links").select("id", head).eq("status", "active").not("key_ciphertext", "is", null);
    const [kms, old, linkReq, signinReq, held, deleg] = await Promise.all([
      base().like("key_ciphertext", "kms1.%"),
      base().not("key_ciphertext", "like", "kms1.%"),
      supabaseAdmin.from("hme_link_requests").select("challenge_id", head).is("consumed_at", null).gt("expires_at", now).not("recipient_priv_ciphertext", "like", "kms1.%"),
      supabaseAdmin.from("key_signin_requests").select("challenge_id", head).is("consumed_at", null).gt("expires_at", now).not("recipient_priv_ciphertext", "like", "kms1.%"),
      supabaseAdmin.from("key_signin_requests").select("challenge_id", head).is("replaced_at", null).not("pending_link", "is", null).not("pending_link->>key_ciphertext", "like", "kms1.%"),
      supabaseAdmin.from("wallet_delegations").select("id", head).not("key_ciphertext", "is", null),
    ]);
    if ([kms, old, linkReq, signinReq, held, deleg].some((r) => r.error)) throw new Error("Couldn't count stored keys");
    const state = pocketKmsState();
    const oldLocked = old.count ?? 0;
    const oldTemp = (linkReq.count ?? 0) + (signinReq.count ?? 0) + (held.count ?? 0) + (deleg.count ?? 0);
    return {
      kmsConfigured: state === "on", kmsIncomplete: state === "incomplete",
      kmsLocked: kms.count ?? 0, oldLocked, oldPasswordPresent: legacyPasswordPresent(), oldTemp,
      safeToRetire: state === "on" && oldLocked === 0 && oldTemp === 0,
    } satisfies PocketKeyProtection;
  });

/**
 * Re-lock every active stored pocket key that still uses the old single password under AWS KMS.
 * Each key is checked to open to the same value before it is saved; the database only accepts
 * old → KMS, compare-and-set. Coins don't move and members notice nothing. Admins only.
 */
export const movePocketKeysToKms = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context as never);
    const { pocketKmsConfigured, rewrapUnderKms } = await import("./delegation.server");
    if (!pocketKmsConfigured()) throw new Error("AWS KMS for pocket keys isn't set up yet (SEEDS_POCKET_KMS_KEY).");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows, error } = await supabaseAdmin.from("hme_links").select("id, key_ciphertext")
      .eq("status", "active").not("key_ciphertext", "is", null).not("key_ciphertext", "like", "kms1.%").limit(200);
    if (error) throw new Error("Couldn't read stored keys");
    let moved = 0, failed = 0;
    for (const r of rows ?? []) {
      try {
        const next = await rewrapUnderKms(r.key_ciphertext!, `link:${r.id}`);
        const { data: ok, error: e } = await supabaseAdmin.rpc("rewrap_pocket_key", { p_link: r.id, p_old: r.key_ciphertext!, p_new: next });
        if (e || !ok) { failed++; continue; }
        moved++;
      } catch (e) {
        failed++;
        console.error("[pocket-kms] re-lock failed", r.id, e instanceof Error ? e.message : e);
      }
    }
    console.log("[pocket-kms] re-locked", { by: context.userId, moved, failed });
    return { moved, failed };
  });
