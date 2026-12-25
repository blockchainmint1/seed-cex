import { createServerFn } from "@tanstack/react-start";
import { adminUnlocked, requireAdmin } from "@/lib/admin-guard";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { onlineNow, P2P_ASSET_IDS, P2P_ASSETS, type P2pAsset } from "@/lib/p2p-config";
import { offerRange } from "@/lib/p2p-range";
import { isP2pEmergencyApproval, p2pEmergencyCodeProblem, p2pEmergencyState, p2pStatusAttempt } from "@/lib/p2p-emergency";
import { normalizePostalCode, postalCodeProblem, publicLocation } from "@/lib/p2p-location";

const admin = async () => (await import("@/integrations/supabase/client.server")).supabaseAdmin;
const engine = () => import("./p2p.server");

const namesFor = async (ids: string[]) => (await import("./p2p-offers.server")).namesFor(ids);

/** Admin powers need the role + 12-hour console code; emergency release requires a new code within two minutes. */
async function isAdmin(supabase: { from: (t: "user_roles" | "profiles") => any }, userId: string, claims: unknown) {
  return adminUnlocked({ supabase, userId, claims });
}

/* --------------------------------- public --------------------------------- */

export const listOffers = createServerFn({ method: "GET" })
  .inputValidator((i) =>
    z
      .object({
        side: z.enum(["sell", "buy"]).default("sell"),
        asset: z.enum(P2P_ASSET_IDS).optional(),
        method: z.string().max(60).optional(),
        amount: z.number().positive().optional(),
        region: z.string().trim().max(80).optional(),
        onlineOnly: z.boolean().optional(),
      })
      .parse(i ?? {}),
  )
  .handler(async ({ data }) => (await import("./p2p-offers.server")).marketOffers(data));

/** The same list for a signed-in member. An early-access member also sees early-access sellers' USDC payout while that path is in its early-access stage. */
export const listOffersForMe = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({
        side: z.enum(["sell", "buy"]).default("sell"),
        asset: z.enum(P2P_ASSET_IDS).optional(),
        method: z.string().max(60).optional(),
        amount: z.number().positive().optional(),
        region: z.string().trim().max(80).optional(),
        onlineOnly: z.boolean().optional(),
      })
      .parse(i ?? {}),
  )
  .handler(async ({ data, context }) => {
    const { isEarlyAccess } = await import("@/lib/paths/access.server");
    return (await import("./p2p-offers.server")).marketOffers(data, { earlyAccess: await isEarlyAccess(context.userId) });
  });

async function touchSeen(userId: string) {
  const db = await admin();
  await db.from("p2p_profiles").update({ last_seen_at: new Date().toISOString() }).eq("user_id", userId);
}

/** Completed P2P trades (either side) — used for new-buyer limits and first-trade warnings. */
async function completedCount(userId: string) {
  const db = await admin();
  const { count } = await db
    .from("p2p_trades")
    .select("id", { count: "exact", head: true })
    .or(`seller_id.eq.${userId},buyer_id.eq.${userId}`)
    .eq("status", "released");
  return count ?? 0;
}

async function isBlockedPair(a: string, b: string) {
  const db = await admin();
  const { data } = await db
    .from("p2p_blocks")
    .select("blocker_id")
    .or(`and(blocker_id.eq.${a},blocked_id.eq.${b}),and(blocker_id.eq.${b},blocked_id.eq.${a})`)
    .limit(1);
  return Boolean(data?.length);
}
export const getP2pMarketPrices = createServerFn({ method: "GET" }).handler(async () => {
  const { marketPrice } = await engine();
  const out: Record<string, number | null> = {};
  await Promise.all(P2P_ASSET_IDS.map(async (a) => { out[a] = await marketPrice(a); }));
  return out;
});

export const getSellerProfile = createServerFn({ method: "GET" })
  .inputValidator((i) => z.object({ handle: z.string().min(1).max(40) }).parse(i))
  .handler(async ({ data }) => {
    const db = await admin();
    const { data: p } = await db.from("p2p_profiles").select("*").ilike("handle", data.handle).maybeSingle();
    if (!p) return null;
    const { statsFor, effectivePrice } = await engine();
    const [stats, { data: offers }, { data: fb }, { data: history }, { data: hme }] = await Promise.all([
      statsFor([p.user_id]),
      db
        .from("p2p_offers")
        .select("id, asset, mirror_usdc, price, price_mode, margin_pct, fee_pct, min_fiat, max_fiat, payment_methods, verified_balance, verified_at, window_minutes")
        .eq("seller_id", p.user_id)
        .eq("side", "sell")
        .eq("active", true),
      db.from("p2p_feedback").select("from_id, positive, comment, created_at").eq("to_id", p.user_id).order("created_at", { ascending: false }).limit(50),
      db
        .from("p2p_trades")
        .select("asset, crypto_amount, fiat_amount, payment_method, status, created_at, paid_at, released_at")
        .eq("seller_id", p.user_id)
        .in("status", ["released", "cancelled"])
        .order("created_at", { ascending: false })
        .limit(30),
      db.from("profiles").select("hm_member_id").eq("id", p.user_id).maybeSingle(),
    ]);
    const [names, miners] = await Promise.all([
      namesFor((fb ?? []).map((f) => f.from_id)),
      (await import("./p2p-offers.server")).minerBadgesQuick([{ id: p.user_id, hm_member_id: hme?.hm_member_id ?? null }]),
    ]);
    // Offers show only while the seller has Seeds Pro; the track record stays public either way.
    const { p2pListers } = await import("./billing/plans.server");
    if (!(await p2pListers([p.user_id])).has(p.user_id)) offers?.splice(0);
    // Same rule as the marketplace: re-read stale pockets, and show only the range the pocket covers.
    const { refreshOffer } = await engine();
    await Promise.all(
      (offers ?? [])
        .filter((o) => !o.verified_at || Date.now() - new Date(o.verified_at).getTime() > 5 * 60_000)
        .slice(0, 8)
        .map(async (o) => {
          const v = await refreshOffer(o.id).catch(() => null);
          if (v !== null) o.verified_balance = v;
        }),
    );
    return {
      handle: p.handle,
      bio: p.bio,
      location: publicLocation(p),
      languages: p.languages,
      hours:
        p.hours_from != null && p.hours_to != null
          ? `${String(p.hours_from).padStart(2, "0")}:00–${String(p.hours_to).padStart(2, "0")}:00${p.tz ? ` ${p.tz}` : ""}`
          : p.hours,
      since: p.created_at,
      miner: miners.has(p.user_id),
      stats: stats[p.user_id],
      offers: await Promise.all(
        (offers ?? []).flatMap((row) => {
          const { verified_balance, verified_at: _v, min_fiat, max_fiat, mirror_usdc, ...o } = row;
          const mirrored = o.asset === "TSD" && mirror_usdc;
          return [
            { ...o, mirror_usdc, verified_balance, min_fiat, max_fiat, mirrored: false },
            ...(mirrored ? [{ ...o, mirror_usdc, verified_balance, min_fiat, max_fiat, mirrored: true }] : []),
          ];
        }).map(async ({ verified_balance, min_fiat, max_fiat, mirrored, ...o }) => {
          const price = await effectivePrice(o);
          const { mirrorAvailableUsdc, p2pMirrorOpen, P2P_MIRROR_CUSHION_BPS } = await import("./p2p-mirror");
          if (mirrored && !p2pMirrorOpen()) return null;
          // Only the covered range leaves the server, never the pocket balance itself.
          const available = mirrored ? mirrorAvailableUsdc(Number(verified_balance)) : Number(verified_balance);
          const r = offerRange({ side: "sell", minFiat: Number(min_fiat), maxFiat: Number(max_fiat), available, price });
          return { ...o, asset: mirrored ? "USDC" : o.asset, mirrorUsdc: mirrored, reserveCushionBps: mirrored ? P2P_MIRROR_CUSHION_BPS : 0, price, fundsOk: Number(verified_balance) > 0, minFiat: r.min, maxFiat: r.live ? r.max : null };
        }),
      ).then((rows) => rows.filter((o) => o !== null)),
      feedback: (fb ?? []).map((f) => ({ by: names[f.from_id], positive: f.positive, comment: f.comment, at: f.created_at })),
      history: (history ?? []).map((h) => ({
        asset: h.asset,
        fiat: Math.round(Number(h.fiat_amount) / 10) * 10, // rounded for privacy
        method: h.payment_method,
        status: h.status,
        at: h.created_at,
        releaseMin:
          h.paid_at && h.released_at
            ? (new Date(h.released_at).getTime() - new Date(h.paid_at).getTime()) / 60000
            : null,
      })),
    };
  });

/* ---------------------------------- seller --------------------------------- */

export const getMyP2p = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = await admin();
    const me = context.userId;
    // Fast part only: database rows. The slow live pocket re-read is checkMyP2pPockets,
    // so the trader profile shows at once instead of waiting on the TEXITcoin node.
    const [{ data: profile }, { data: offers }, { data: trades }, { data: wallet }, { data: acct }, { data: blocks }, { data: bundleSeller }] = await Promise.all([
      db.from("p2p_profiles").select("*").eq("user_id", me).maybeSingle(),
      db.from("p2p_offers").select("*, p2p_offer_instructions(instructions)").eq("seller_id", me).is("removed_at", null).order("created_at", { ascending: false }),
      db
        .from("p2p_trades")
        .select("id, seller_id, buyer_id, asset, crypto_amount, reserve_asset, reserve_amount, conversion_route_id, fiat_amount, payment_method, status, flagged_reason, created_at")
        .or(`seller_id.eq.${me},buyer_id.eq.${me}`)
        .order("created_at", { ascending: false })
        .limit(100),
      db.from("wallets").select("txc_address, evm_address").eq("user_id", me).maybeSingle(),
      db.from("profiles").select("display_name").eq("id", me).maybeSingle(),
      db.from("p2p_blocks").select("blocked_id").eq("blocker_id", me),
      db.from("p2p_bundle_sellers").select("status, admin_note, requested_at, reviewed_at").eq("user_id", me).maybeSingle(),
    ]);
    const { statsFor } = await engine();
    const { activeLink } = await import("@/lib/pocket-send/pocket.server");
    const [names, blockedNames, stats, linked] = await Promise.all([
      namesFor((trades ?? []).flatMap((t) => [t.seller_id, t.buyer_id])),
      namesFor((blocks ?? []).map((b) => b.blocked_id)),
      statsFor([me]),
      activeLink(me).then(Boolean).catch(() => false),
      touchSeen(me),
    ]);
    const { p2pListers } = await import("./billing/plans.server");
    // Display flag only (audit PP1): a plan-lookup failure must not take the desk and its open trades down; saveOffer still checks for real.
    const canList = await p2pListers([me]).then((s) => s.has(me)).catch((e: unknown) => {
      console.error("[p2p] plan lookup failed for the desk", e instanceof Error ? e.message : e);
      return false;
    });
    return {
      profile,
      /** Seeds Pro (grace days included): may post offers, and existing offers show on the marketplace. */
      canList,
      bundleSeller: bundleSeller ? {
        status: bundleSeller.status as "requested" | "approved" | "paused" | "declined",
        adminNote: bundleSeller.admin_note,
        requestedAt: bundleSeller.requested_at,
        reviewedAt: bundleSeller.reviewed_at,
      } : null,
      displayName: acct?.display_name ?? null,
      blocked: (blocks ?? []).map((b) => ({ id: b.blocked_id, handle: blockedNames[b.blocked_id] })),
      stats: stats[me],
      hasWallet: linked || Boolean(wallet?.txc_address),
      offers: (offers ?? []).map((o) => ({
        id: o.id,
        side: (o.side === "buy" ? "buy" : "sell") as "sell" | "buy",
        autoReply: o.auto_reply,
        newBuyerMax: Number(o.new_buyer_max_fiat),
        minTrades: o.min_counterparty_trades,
        asset: o.asset as P2pAsset,
        mirrorUsdc: o.mirror_usdc === true,
        price: Number(o.price),
        priceMode: (o.price_mode === "market" ? "market" : "fixed") as "fixed" | "market",
        marginPct: Number(o.margin_pct),
        feePct: Number(o.fee_pct),
        minFiat: Number(o.min_fiat),
        maxFiat: Number(o.max_fiat),
        methods: o.payment_methods,
        terms: o.terms,
        windowMinutes: o.window_minutes,
        active: o.active,
        /** Last saved check; checkMyP2pPockets replaces it with a live read. */
        verified: Number(o.verified_balance),
        shown: null as ReturnType<typeof offerRange> | null,
        pocketBlocker: null as string | null,
        /** True until the live pocket check for this sell ad has come back. */
        checking: o.side !== "buy",
        instructions: (o.p2p_offer_instructions as { instructions: string } | null)?.instructions ?? "",
      })),
      trades: (trades ?? []).map((t) => ({
        id: t.id,
        role: t.seller_id === me ? ("seller" as const) : ("buyer" as const),
        counterparty: names[t.seller_id === me ? t.buyer_id : t.seller_id],
        asset: t.asset,
        crypto: Number(t.crypto_amount),
        mirror: t.reserve_asset === "TSD" ? { reserveAsset: "TSD" as const, reserveAmount: Number(t.reserve_amount), started: Boolean(t.conversion_route_id) } : null,
        fiat: Number(t.fiat_amount),
        method: t.payment_method,
        status: t.status,
        flagged: Boolean(t.flagged_reason),
        at: t.created_at,
      })),
    };
  });

/**
 * Live pocket check for my own sell ads (the slow part of the desk). Each coin's
 * pocket is read once and shared by every ad for that coin; each ad's saved
 * verified balance is updated, and the range buyers see is worked out the same
 * way as on the marketplace (offerRange).
 */
export const checkMyP2pPockets = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = await admin();
    const me = context.userId;
    const { data: offers } = await db
      .from("p2p_offers")
      .select("id, asset, side, price, price_mode, margin_pct, min_fiat, max_fiat")
      .eq("seller_id", me)
      .neq("side", "buy");
    const { pocketStatus, setAsideAmount, effectivePrice } = await engine();
    const assets = [...new Set((offers ?? []).map((o) => o.asset as P2pAsset))];
    const perAsset: Record<string, { balance: number | null; blocker: string | null; locked: number }> = {};
    await Promise.all(
      assets.map(async (a) => {
        const [st, locked] = await Promise.all([
          pocketStatus(me, a, { display: true }).catch(() => ({ balance: null, blocker: "Couldn't read your pocket" })),
          setAsideAmount(me, a).catch(() => Infinity),
        ]);
        perAsset[a] = { balance: st.balance, blocker: st.blocker, locked };
      }),
    );
    const now = new Date().toISOString();
    const out: Record<string, { verified: number; shown: ReturnType<typeof offerRange>; pocketBlocker: string | null }> = {};
    await Promise.all(
      (offers ?? []).map(async (o) => {
        const a = perAsset[o.asset];
        if (!a) return;
        const verified = Math.max(0, Number(((a.balance ?? 0) - a.locked).toFixed(8))); // QA-0019: whole coin units, no float tail
        const [price] = await Promise.all([
          effectivePrice(o).catch(() => 0),
          db.from("p2p_offers").update({ verified_balance: verified, verified_at: now }).eq("id", o.id),
        ]);
        out[o.id] = {
          verified,
          shown: offerRange({ side: "sell", minFiat: Number(o.min_fiat), maxFiat: Number(o.max_fiat), available: verified, price }),
          pocketBlocker: a.blocker,
        };
      }),
    );
    return out;
  });

export const saveP2pProfile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({
        handle: z.string().trim().regex(/^[a-zA-Z0-9_-]{3,24}$/, "3–24 letters, numbers, - or _"),
        bio: z.string().max(600),
        location: z.string().max(80).optional(),
        country: z.string().trim().max(60).optional(),
        postalCode: z.string().trim().max(20).refine((value) => !postalCodeProblem(value), "Use 2–20 letters, numbers, spaces or hyphens.").optional(),
        languages: z.array(z.string().max(30)).max(8),
        hours: z.string().max(80).optional(),
        hoursFrom: z.number().int().min(0).max(23).nullable().optional(),
        hoursTo: z.number().int().min(0).max(23).nullable().optional(),
        tz: z.string().trim().max(64).optional(),
        away: z.boolean().optional(),
        quickReplies: z.array(z.string().trim().min(1).max(200)).max(10).optional(),
        paymentDetails: z.record(z.string().max(60), z.string().max(2000)).optional(),
      })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    const db = await admin();
    const { data: taken } = await db.from("p2p_profiles").select("user_id").ilike("handle", data.handle).maybeSingle();
    if (taken && taken.user_id !== context.userId) throw new Error("That handle is taken");
    const { away, quickReplies, paymentDetails, hoursFrom, hoursTo, tz, country, postalCode, ...base } = data;
    const { error } = await db
      .from("p2p_profiles")
      .upsert(
        {
          user_id: context.userId,
          ...base,
          ...(country !== undefined ? { country } : {}),
          ...(postalCode !== undefined ? { postal_code: postalCode ? normalizePostalCode(postalCode) : null } : {}),
          ...(hoursFrom !== undefined ? { hours_from: hoursFrom } : {}),
          ...(hoursTo !== undefined ? { hours_to: hoursTo } : {}),
          ...(tz !== undefined ? { tz } : {}),
          ...(away !== undefined ? { away } : {}),
          ...(quickReplies ? { quick_replies: quickReplies } : {}),
          ...(paymentDetails ? { payment_details: paymentDetails } : {}),
          last_seen_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" },
      );
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** The seller's own one-tap choice. On needs a fresh authenticator code; every change is announced to them. */
export const setP2pOneTap = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ on: z.boolean() }).parse(i))
  .handler(async ({ data, context }) => {
    const db = await admin();
    const me = context.userId;
    const [{ data: prof }, { data: acct }] = await Promise.all([
      db.from("p2p_profiles").select("user_id, one_tap_release").eq("user_id", me).maybeSingle(),
      db.from("profiles").select("telegram_chat_id, telegram_verified").eq("id", me).maybeSingle(),
    ]);
    const { freshTwoFactor } = await import("./two-factor");
    const { oneTapChangeProblem } = await import("./p2p-one-tap");
    const { chatTrusted } = await import("./step-up/step-up.server");
    const telegramReady = acct?.telegram_verified === true && Boolean(acct.telegram_chat_id) && (await chatTrusted(me, acct.telegram_chat_id));
    const problem = oneTapChangeProblem({ on: data.on, hasProfile: Boolean(prof), codeFresh: freshTwoFactor(context.claims as never, Math.floor(Date.now() / 1000)), telegramReady });
    if (problem) throw new Error(problem);
    if (prof?.one_tap_release === data.on) return { ok: true, on: data.on };
    const { error } = await db.from("p2p_profiles").update({ one_tap_release: data.on, one_tap_changed_at: new Date().toISOString() }).eq("user_id", me);
    if (error) throw new Error(error.message);
    const { notifyUser } = await import("./telegram.server");
    await notifyUser(me, "notify_login", data.on
      ? "🌱 <b>Seeds P2P</b>\nOne-tap approval is now ON. When a buyer marks a trade paid, you can release the coins from this chat with one tap, without signing in. If this wasn't you, switch it off in Account → P2P trading and contact support@honest.money."
      : "🌱 <b>Seeds P2P</b>\nOne-tap approval is now off. Releases start from the trade page again.");
    const { emailAccountChange } = await import("@/lib/email/send.server");
    await emailAccountChange(me, "P2P one-tap approval", [data.on ? "Switched on: Telegram alone can release a P2P sale to its buyer" : "Switched off"],
      "switch it off in Account → P2P trading, then sign out of Honest.Money everywhere and contact support@honest.money.").catch(() => {});
    return { ok: true, on: data.on };
  });

/** Quick toggle: Online / Away. Away hides every ad you own. */
export const setP2pAway = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ away: z.boolean() }).parse(i))
  .handler(async ({ data, context }) => {
    const db = await admin();
    const { error } = await db
      .from("p2p_profiles")
      .update({ away: data.away, last_seen_at: new Date().toISOString() })
      .eq("user_id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const saveOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({
        id: z.string().uuid().optional(),
        side: z.enum(["sell", "buy"]).default("sell"),
        asset: z.enum(P2P_ASSET_IDS),
        mirrorUsdc: z.boolean().default(false),
        price: z.number().positive().max(10_000_000),
        priceMode: z.enum(["fixed", "market"]).default("fixed"),
        marginPct: z.number().min(-50).max(50).default(0),
        feePct: z.number().min(0).max(20),
        minFiat: z.number().min(1),
        maxFiat: z.number().min(1).max(1_000_000),
        methods: z.array(z.string().trim().min(1).max(60)).min(1).max(10),
        instructions: z.string().trim().max(2000).default(""),
        terms: z.string().max(1000),
        windowMinutes: z.number().int().min(10).max(240),
        active: z.boolean(),
        autoReply: z.string().trim().max(600).default(""),
        newBuyerMax: z.number().min(0).max(1_000_000).default(0),
        minTrades: z.number().int().min(0).max(500).default(0),
      })
      .refine((d) => d.maxFiat >= d.minFiat, "Max must be at least the min")
      .refine((d) => d.side === "buy" || d.instructions.length >= 5, "Add payment instructions for buyers")
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    const db = await admin();
    const { data: prof } = await db.from("p2p_profiles").select("user_id").eq("user_id", context.userId).maybeSingle();
    if (!prof) throw new Error("Create your trader profile first");
    // Posting or switching on an offer needs Seeds Pro; pausing one you already have never does.
    if (!data.id || data.active) {
      const { p2pListers } = await import("./billing/plans.server");
      const { P2P_LISTING_PROBLEM } = await import("./billing/plans");
      if (!(await p2pListers([context.userId])).has(context.userId)) throw new Error(P2P_LISTING_PROBLEM);
    }
    const { mirrorOfferProblem } = await import("./p2p-mirror");
    const mirrorProblem = mirrorOfferProblem({ side: data.side, asset: data.asset, mirrorUsdc: data.mirrorUsdc });
    if (mirrorProblem) throw new Error(mirrorProblem);
    const row = {
      seller_id: context.userId,
      side: data.side,
      mirror_usdc: data.side === "sell" && data.asset === "TSD" && data.mirrorUsdc,
      auto_reply: data.autoReply,
      new_buyer_max_fiat: data.newBuyerMax,
      min_counterparty_trades: data.minTrades,
      asset: data.asset,
      price: data.price,
      price_mode: data.priceMode,
      margin_pct: data.marginPct,
      fee_pct: data.feePct,
      min_fiat: data.minFiat,
      max_fiat: data.maxFiat,
      payment_methods: data.methods,
      terms: data.terms,
      window_minutes: data.windowMinutes,
      active: data.active,
      updated_at: new Date().toISOString(),
    };
    let id = data.id;
    if (id) {
      const { data: upd, error } = await db.from("p2p_offers").update(row).eq("id", id).eq("seller_id", context.userId).is("removed_at", null).select("id");
      if (error) throw new Error(error.message);
      if (!upd?.length) throw new Error("This listing was removed");
    } else {
      const { data: ins, error } = await db.from("p2p_offers").insert(row).select("id").single();
      if (error) throw new Error(error.message);
      id = ins.id;
    }
    await db.from("p2p_offer_instructions").upsert({ offer_id: id!, instructions: data.instructions });
    const { refreshOffer } = await engine();
    const verified = await refreshOffer(id!).catch(() => 0);
    const { effectivePrice } = await engine();
    const price = data.side === "sell" ? await effectivePrice(row).catch(() => 0) : 0;
    const shown = data.side === "sell" ? offerRange({ side: "sell", minFiat: data.minFiat, maxFiat: data.maxFiat, available: verified ?? 0, price }) : null;
    return { id, verified, shown };
  });

/** Take a listing down for good (QA: no way to delete). Kept for trade history; refused while a trade on it is still open. */
export const removeOffer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    const db = await admin();
    const { count } = await db
      .from("p2p_trades")
      .select("id", { count: "exact", head: true })
      .eq("offer_id", data.id)
      .in("status", ["open", "paid", "disputed"]);
    if ((count ?? 0) > 0) throw new Error("Finish the open trade on this listing before removing it");
    const now = new Date().toISOString();
    const { data: upd, error } = await db
      .from("p2p_offers")
      .update({ active: false, removed_at: now, updated_at: now })
      .eq("id", data.id)
      .eq("seller_id", context.userId)
      .is("removed_at", null)
      .select("id");
    if (error) throw new Error(error.message);
    if (!upd?.length) throw new Error("Ad is no longer available");
    return { ok: true };
  });

/* ---------------------------------- trades --------------------------------- */

export const openTrade = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({
        offerId: z.string().uuid(),
        fiat: z.number().positive(),
        method: z.string().min(1).max(60),
        /** USDC only when this TSD sell ad has its reviewed mirror enabled. */
        deliveryAsset: z.enum(P2P_ASSET_IDS).optional(),
        buyerAddress: z.string().trim().max(120).optional(),
        buyerAddressConfirmed: z.boolean().optional(),
        /** Known keys only are retained, always as an unverified claim about the opened link. */
        deliveryApp: z.string().trim().max(20).optional(),
        /** Only when answering a buy ad: the responding seller's payment instructions. */
        instructions: z.string().trim().max(2000).optional(),
      })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    const db = await admin();
    const me = context.userId;
    const { data: o } = await db
      .from("p2p_offers")
      .select("*, p2p_offer_instructions(instructions)")
      .eq("id", data.offerId)
      .eq("active", true)
      .maybeSingle();
    if (!o) throw new Error("Ad is no longer available");
    if (o.seller_id === me) throw new Error("You can't trade with your own ad");
    {
      const { p2pListers } = await import("./billing/plans.server");
      if (!(await p2pListers([o.seller_id])).has(o.seller_id)) throw new Error("This ad isn't available any more.");
    }
    const { isClosedAccount } = await import("./close-account/closed-guard.server");
    if (await isClosedAccount(o.seller_id) || await isClosedAccount(me)) throw new Error("This ad isn't available any more.");
    if (!o.payment_methods.includes(data.method)) throw new Error("That payment method isn't on this ad");
    if (data.fiat < Number(o.min_fiat) || data.fiat > Number(o.max_fiat))
      throw new Error(`Amount must be between $${o.min_fiat} and $${o.max_fiat}`);
    if (await isBlockedPair(me, o.seller_id)) throw new Error("You can't trade with this user");

    const buyAd = o.side === "buy";
    const sellerId = buyAd ? me : o.seller_id;
    const buyerId = buyAd ? o.seller_id : me;
    const offerAsset = o.asset as P2pAsset;
    const asset = (data.deliveryAsset ?? offerAsset) as P2pAsset;
    const { mirrorDeliveryAllowed } = await import("./p2p-mirror");
    // USDC payout from a TSD listing: the owner's switch must allow both the buyer and the seller.
    const mirrorOpen = asset !== offerAsset ? await (await import("@/lib/paths/access.server")).pathOpenToAll("p2p_mirror", [buyerId, sellerId]) : false;
    if (!mirrorDeliveryAllowed({ side: buyAd ? "buy" : "sell", offerAsset, deliveryAsset: asset, mirrorUsdc: o.mirror_usdc, open: mirrorOpen })) {
      throw new Error(asset === "USDC" && offerAsset === "TSD" ? "This seller's USDC payout isn't open for trades with your account yet. Choose TSD or another seller. Nothing was opened." : "That coin isn't offered on this listing.");
    }
    const mirrored = offerAsset === "TSD" && asset === "USDC";
    // A trader frozen after a vanished exchange payment can't start P2P trades either (audit #3 follow-up).
    {
      const { tradingFrozenReason } = await import("@/lib/settle/confirm.server");
      if (await tradingFrozenReason(me)) throw new Error("Trading is paused on your account while the team reviews a trade payment. Contact support from the Help page.");
      if (await tradingFrozenReason(o.seller_id)) throw new Error("This trader can't take new trades right now.");
    }

    // Trust & safety: ad owner's requirements for the person responding.
    const myCount = await completedCount(me);
    if (myCount < o.min_counterparty_trades)
      throw new Error(`This trader only works with people who have ${o.min_counterparty_trades}+ completed trades (you have ${myCount})`);
    const newBuyerMax = Number(o.new_buyer_max_fiat);
    if (!buyAd && newBuyerMax > 0 && myCount < 3 && data.fiat > newBuyerMax)
      throw new Error(`New buyers can spend up to $${newBuyerMax} with this seller until they finish 3 trades`);

    // An address handed in by the buyer (partner wallets): TSD sell ads only, checked now so
    // a bad address is refused before the buyer pays the seller. Rules: p2p-deliver.ts.
    let to: string | undefined;
    let outsideDelivery = false;
    let deliveryAppClaim: string | null = null;
    if (data.buyerAddress) {
      const { receiveAddress, validDestination } = await import("@/lib/pocket-send/pocket.server");
      const { outsideDeliveryProblem, parseDeliverSearch } = await import("./p2p-deliver");
      const leg = P2P_ASSETS[asset].leg;
      const problem = outsideDeliveryProblem({
        buyAd,
        asset,
        to: data.buyerAddress,
        validForCoin: await validDestination(leg, data.buyerAddress),
        sellerAddress: await receiveAddress(sellerId, leg),
        confirmed: data.buyerAddressConfirmed === true,
      });
      if (problem) throw new Error(problem);
      to = data.buyerAddress;
      outsideDelivery = true;
      deliveryAppClaim = parseDeliverSearch({ app: data.deliveryApp }).app ?? null;
    }
    if (!to) {
      const { receiveAddress } = await import("@/lib/pocket-send/pocket.server");
      to = (await receiveAddress(buyerId, P2P_ASSETS[asset].leg)) ?? undefined;
    }
    if (!to) throw new Error(buyAd ? "The buyer hasn't linked a wallet yet" : "Link your HME Wallet first (Account → Security) so we know where to send your coins");

    let instructions = (o.p2p_offer_instructions as { instructions: string } | null)?.instructions ?? "";
    if (buyAd) {
      const { data: prof } = await db.from("p2p_profiles").select("payment_details").eq("user_id", me).maybeSingle();
      const saved = (prof?.payment_details as Record<string, string> | null)?.[data.method] ?? "";
      instructions = (data.instructions || saved).trim();
      if (instructions.length < 5) throw new Error("Add your payment instructions so the buyer knows how to pay you");
      if (data.instructions) {
        const next = { ...((prof?.payment_details as Record<string, string>) ?? {}), [data.method]: data.instructions };
        await db.from("p2p_profiles").update({ payment_details: next }).eq("user_id", me);
      }
    }

    const feePct = Number(o.fee_pct);
    const { effectivePrice, p2pAlert, pocketBalance, setAsideAmount, systemMessage } = await engine();
    const price = await effectivePrice(o);
    const feeFiat = +(data.fiat * (feePct / 100)).toFixed(2);
    const crypto = +((data.fiat - feeFiat) / price).toFixed(P2P_ASSETS[asset].decimals);
    const { mirrorReserveAmount, mirrorAvailableUsdc } = await import("./p2p-mirror");
    const reserveAsset = mirrored ? "TSD" as const : asset;
    const reserveAmount = mirrored ? mirrorReserveAmount(crypto) : crypto;
    if (mirrored && !(reserveAmount > 0)) throw new Error("Couldn't calculate the mirrored TSD reservation. Nothing was opened.");

    // Audit C2: the seller's free-coins check and the sale that holds the coins run one at
    // a time per seller, so two buyers at once can't both be promised the same coins.
    const { withPocketSpendLock } = await import("@/lib/set-asides.server");
    const t = await withPocketSpendLock(sellerId, async () => {
      // Lock: the seller's pocket must cover this trade on top of everything already set aside
      // (other P2P sales, open exchange orders, exchange trades being paid).
      const [bal, locked] = await Promise.all([pocketBalance(sellerId, reserveAsset), setAsideAmount(sellerId, reserveAsset).catch(() => Infinity)]);
      if (bal === null) throw new Error(buyAd ? "We couldn't read your trading pocket — authorize it on the Wallet page first" : "We couldn't verify the seller's funds right now — try another seller");
      if (bal - locked + 1e-8 < reserveAmount) {
        if (buyAd) throw new Error("Your trading pocket doesn't have enough for that amount");
        const available = mirrored ? mirrorAvailableUsdc(bal - locked) : bal - locked;
        const r = offerRange({ side: "sell", minFiat: Number(o.min_fiat), maxFiat: Number(o.max_fiat), available, price });
        throw new Error(r.live ? `This seller's pocket covers up to $${r.max.toFixed(2)} right now. Try a smaller amount.` : "This seller doesn't have enough funds in their trading pocket right now. Try another seller.");
      }

      // A buyer must never pay for a sale the seller can't afford to send. Keep the
      // usual UTXO fee reserve, and run the same live EVM gas check as order fills.
      const leg = P2P_ASSETS[reserveAsset].leg;
      const [{ getLeg }, { feeReserveFor, orderCoverProblem }] = await Promise.all([
        import("@/lib/chains"),
        import("@/lib/order-readiness"),
      ]);
      const reserveProblem = orderCoverProblem({ symbol: reserveAsset, balance: bal, committed: locked, need: reserveAmount, feeReserve: feeReserveFor(leg) });
      if (reserveProblem) throw new Error(reserveProblem);
      if (mirrored) {
        // No USDC balance is required yet, but the seller must already be able to pay
        // the final Ethereum transfer fee. Conversion never starts without this room.
        const { pocketSender, pocketLegBalance, pocketFeeProblem } = await import("@/lib/pocket-send/pocket.server");
        const sender = await pocketSender(sellerId, "usdc");
        if (!sender.ok) throw new Error(sender.reason);
        const feeProblem = await pocketFeeProblem("usdc", sender.address, to!, crypto, await pocketLegBalance(sender.address, "usdc", 0));
        if (feeProblem) throw new Error(feeProblem);
      } else if (getLeg(leg).kind === "evm") {
        const { pocketSender, pocketLegBalance, pocketFeeProblem } = await import("@/lib/pocket-send/pocket.server");
        const sender = await pocketSender(sellerId, leg);
        if (!sender.ok) throw new Error(sender.reason);
        const fullBalance = await pocketLegBalance(sender.address, leg, locked + crypto);
        const feeProblem = await pocketFeeProblem(leg, sender.address, sender.address, locked + crypto, fullBalance);
        if (feeProblem) throw new Error(feeProblem);
      }

      const { data: row, error } = await db
        .from("p2p_trades")
        .insert({
          offer_id: o.id,
          seller_id: sellerId,
          buyer_id: buyerId,
          asset,
          price,
          fee_pct: feePct,
          crypto_amount: crypto,
          reserve_asset: mirrored ? "TSD" : null,
          reserve_amount: mirrored ? reserveAmount : null,
          fiat_amount: data.fiat,
          fee_fiat: feeFiat,
          payment_method: data.method,
          instructions,
          buyer_address: to,
          outside_delivery: outsideDelivery,
          buyer_address_confirmed_at: outsideDelivery ? new Date().toISOString() : null,
          delivery_app_claim: deliveryAppClaim,
          expires_at: new Date(Date.now() + o.window_minutes * 60_000).toISOString(),
        })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      return row;
    });
    await systemMessage(
      t.id,
      mirrored
        ? `Trade opened. ${reserveAmount.toFixed(2)} TSD is reserved in the seller's trading pocket to deliver exactly ${crypto.toFixed(2)} USDC after the seller confirms payment. Conversion can take longer than a TSD release; if it stalls, the buyer waits for USDC and the reservation stays in place. Buyer: pay $${data.fiat.toFixed(2)} by ${data.method} within ${o.window_minutes} minutes, then tap "I've paid".`
        : `Trade opened. ${crypto} ${asset} is reserved in the seller's trading pocket. Buyer: pay $${data.fiat.toFixed(2)} by ${data.method} within ${o.window_minutes} minutes, then tap "I've paid".`,
    );
    if (!buyAd && o.auto_reply?.trim()) {
      await db.from("p2p_messages").insert({ trade_id: t.id, sender_id: o.seller_id, body: o.auto_reply.trim() });
    }
    await touchSeen(me);
    if (buyAd) {
      await p2pAlert(buyerId, t.id, `🤝 A seller answered your buy ad: ${crypto} ${asset} for $${data.fiat.toFixed(2)} by ${data.method}. Coins are reserved — open the trade to see how to pay.`);
    } else {
      await p2pAlert(sellerId, t.id, mirrored
        ? `🛒 New mirrored buyer! They want exactly ${crypto.toFixed(2)} USDC for $${data.fiat.toFixed(2)} by ${data.method}. ${reserveAmount.toFixed(2)} TSD is reserved in your pocket; conversion happens only after you approve release.`
        : `🛒 New buyer! They want ${crypto} ${asset} for $${data.fiat.toFixed(2)} by ${data.method}. ${crypto} ${asset} is reserved in your pocket — keep an eye on your account.`);
    }
    const { emailP2pOpened } = await import("@/lib/email/events.server");
    await emailP2pOpened(t.id);
    return { id: t.id };
  });

async function loadForParty(tradeId: string, userId: string, supabase: any, claims: unknown) {
  const db = await admin();
  const { watchTrade } = await engine();
  const t = await watchTrade(tradeId);
  if (!t) throw new Error("Trade not found");
  const party = t.seller_id === userId || t.buyer_id === userId;
  const isAdm = await isAdmin(supabase, userId, claims);
  if (!party && !isAdm) throw new Error("Forbidden");
  return { db, t, isAdm };
}

export const getP2pTrade = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    const { db, t, isAdm } = await loadForParty(data.id, context.userId, context.supabase, context.claims);
    const me = context.userId;
    if (me === t.seller_id && !t.seller_seen_at) {
      await db.from("p2p_trades").update({ seller_seen_at: new Date().toISOString() }).eq("id", t.id);
    }
    const [{ data: msgs }, { data: fb }, { data: votes }, { data: forced }] = await Promise.all([
      db.from("p2p_messages").select("id, sender_id, body, created_at, attachment_path, attachment_name").eq("trade_id", t.id).order("created_at"),
      db.from("p2p_feedback").select("from_id, positive, comment").eq("trade_id", t.id),
      db.from("p2p_dispute_votes").select("vote").eq("trade_id", t.id),
      db.from("p2p_forced_releases").select("admin_id, code_verified_at, created_at").eq("trade_id", t.id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    const names = await namesFor([t.seller_id, t.buyer_id, ...(forced?.admin_id ? [forced.admin_id] : []), ...(msgs ?? []).map((m) => m.sender_id ?? "")]);
    const paths = (msgs ?? []).map((m) => m.attachment_path).filter((p): p is string => Boolean(p));
    const signed: Record<string, string> = {};
    if (paths.length) {
      const { data: urls } = await db.storage.from("p2p-receipts").createSignedUrls(paths, 3600);
      for (const u of urls ?? []) if (u.path && u.signedUrl) signed[u.path] = u.signedUrl;
    }
    const { statsFor } = await engine();
    const other = me === t.seller_id ? t.buyer_id : t.seller_id;
    const [st, { count: together }, { data: myProf }, { data: otherProf }, blocked, buyerDone, { data: otherHme }, { data: sellerHme }] = await Promise.all([
      statsFor([t.seller_id, t.buyer_id]),
      db
        .from("p2p_trades")
        .select("id", { count: "exact", head: true })
        .eq("status", "released")
        .or(`and(seller_id.eq.${t.seller_id},buyer_id.eq.${t.buyer_id}),and(seller_id.eq.${t.buyer_id},buyer_id.eq.${t.seller_id})`),
      db.from("p2p_profiles").select("quick_replies").eq("user_id", me).maybeSingle(),
      db.from("p2p_profiles").select("last_seen_at, away").eq("user_id", other).maybeSingle(),
      db.from("p2p_blocks").select("blocked_id").eq("blocker_id", me).eq("blocked_id", other).maybeSingle(),
      completedCount(t.buyer_id),
      db.from("profiles").select("hm_member_id, hm_status").eq("id", other).maybeSingle(),
      db.from("profiles").select("hm_member_id").eq("id", t.seller_id).maybeSingle(),
    ]);
    const miners = await (await import("./p2p-offers.server")).minerBadgesQuick([{ id: t.seller_id, hm_member_id: sellerHme?.hm_member_id ?? null }]);
    await touchSeen(me);
    const releaseAttempts = await (await engine()).p2pReleaseAttempts(t.id);
    const latestRelease = p2pStatusAttempt(releaseAttempts);
    const emergency = p2pEmergencyState(releaseAttempts);
    const mirror = t.reserve_asset === "TSD" && t.asset === "USDC" ? {
      reserveAsset: "TSD" as const,
      reserveAmount: Number(t.reserve_amount),
      started: Boolean(t.conversion_route_id),
      progress: t.conversion_route_id ? await (await import("./p2p-mirror.server")).mirrorProgress(t) : null,
    } : null;
    return {
      mirror,
      safety: {
        firstTradeTogether: (together ?? 0) === 0,
        buyerCompleted: buyerDone,
        buyerStats: st[t.buyer_id],
        counterpartyOnline: onlineNow(otherProf?.last_seen_at) && !otherProf?.away,
        counterpartyLastSeen: otherProf?.last_seen_at ?? null,
        counterpartyHme: Boolean(otherHme?.hm_member_id) && otherHme?.hm_status === "active",
        blocked: Boolean(blocked.data),
      },
      quickReplies: (myProf?.quick_replies as string[] | undefined) ?? [],
      id: t.id,
      role: me === t.seller_id ? "seller" : me === t.buyer_id ? "buyer" : "admin",
      isAdmin: isAdm,
      asset: t.asset,
      price: Number(t.price),
      feePct: Number(t.fee_pct),
      feeFiat: Number(t.fee_fiat),
      crypto: Number(t.crypto_amount),
      fiat: Number(t.fiat_amount),
      method: t.payment_method,
      instructions: t.instructions,
      buyerAddress: t.buyer_address,
      outsideDelivery: t.outside_delivery === true,
      buyerAddressConfirmedAt: t.buyer_address_confirmed_at,
      status: t.status,
      flagged: t.flagged_reason,
      expiresAt: t.expires_at,
      paidAt: t.paid_at,
      releasedAt: t.released_at,
      releaseTxid: t.release_txid,
      releaseRequest: latestRelease ? { status: latestRelease.status, expiresAt: latestRelease.expires_at, txid: latestRelease.txid ?? null, emergency: isP2pEmergencyApproval(latestRelease) } : null,
      emergencyRelease: isAdm ? emergency : null,
      forcedRelease: forced ? { admin: names[forced.admin_id] ?? "Seeds admin", at: forced.created_at, codeVerifiedAt: forced.code_verified_at } : null,
      disputeReason: t.dispute_reason,
      resolution: t.resolution,
      seller: { handle: names[t.seller_id], stats: st[t.seller_id], miner: miners.has(t.seller_id) },
      buyer: names[t.buyer_id],
      messages: (msgs ?? []).map((m) => ({
        id: m.id,
        mine: m.sender_id === me,
        system: m.sender_id === null,
        who: m.sender_id ? names[m.sender_id] : "Seeds",
        body: m.body,
        at: m.created_at,
        file: m.attachment_path
          ? { name: m.attachment_name ?? "receipt", url: signed[m.attachment_path] ?? null, image: /\.(png|jpe?g|webp|gif)$/i.test(m.attachment_path) }
          : null,
      })),
      myFeedback: (fb ?? []).find((f) => f.from_id === me) ?? null,
      votes: {
        release: (votes ?? []).filter((v) => v.vote === "release").length,
        refund: (votes ?? []).filter((v) => v.vote === "refund").length,
      },
    };
  });

export const sendP2pMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ id: z.string().uuid(), body: z.string().trim().min(1).max(1000) }).parse(i))
  .handler(async ({ data, context }) => {
    const { db, t } = await loadForParty(data.id, context.userId, context.supabase, context.claims);
    await db.from("p2p_messages").insert({ trade_id: t.id, sender_id: context.userId, body: data.body });
    const { p2pAlert } = await engine();
    const other = context.userId === t.seller_id ? t.buyer_id : t.seller_id;
    await p2pAlert(other, t.id, `💬 New message: ${escapeHtml(data.body.slice(0, 200))}`);
    return { ok: true };
  });

function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const UPLOAD_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "application/pdf": "pdf",
};

/** Upload a payment receipt / screenshot into the trade chat. Only the two parties (and admins) can see it. */
export const uploadP2pReceipt = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({
        id: z.string().uuid(),
        name: z.string().trim().min(1).max(120),
        type: z.string().max(60),
        base64: z.string().min(1).max(11_500_000), // ~8 MB
        note: z.string().trim().max(500).optional(),
      })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    const ext = UPLOAD_TYPES[data.type];
    if (!ext) throw new Error("Upload a photo (PNG, JPG, WebP, GIF) or a PDF");
    const { db, t } = await loadForParty(data.id, context.userId, context.supabase, context.claims);
    if (t.status === "released" || t.status === "cancelled") throw new Error("This trade is closed");
    const bytes = Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0));
    if (bytes.byteLength > 8 * 1024 * 1024) throw new Error("File is over 8 MB");
    const path = `${t.id}/${crypto.randomUUID()}.${ext}`;
    const { error } = await db.storage.from("p2p-receipts").upload(path, bytes, { contentType: data.type });
    if (error) throw new Error(error.message);
    await db.from("p2p_messages").insert({
      trade_id: t.id,
      sender_id: context.userId,
      body: data.note || "📎 Attached a file",
      attachment_path: path,
      attachment_name: data.name,
    });
    const { p2pAlert } = await engine();
    const other = context.userId === t.seller_id ? t.buyer_id : t.seller_id;
    await p2pAlert(other, t.id, `📎 ${context.userId === t.buyer_id ? "The buyer" : "The seller"} uploaded a file (${escapeHtml(data.name)}).`);
    return { ok: true };
  });

export const p2pAction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .object({
        id: z.string().uuid(),
        action: z.enum(["paid", "cancel", "release", "dispute"]),
        reason: z.string().max(1000).optional(),
      })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    const { db, t } = await loadForParty(data.id, context.userId, context.supabase, context.claims);
    const me = context.userId;
    const { systemMessage, releaseTrade, p2pAlert } = await engine();
    const now = new Date().toISOString();

    if (data.action === "paid") {
      if (me !== t.buyer_id || t.status !== "open") throw new Error("Only the buyer can mark an open trade paid");
      // Compare-and-set: a double tap (or two tabs) must not post the message or alert twice.
      const { data: moved } = await db.from("p2p_trades").update({ status: "paid", paid_at: now }).eq("id", t.id).eq("status", "open").select("id");
      if (!moved?.length) return { ok: true };
      await systemMessage(t.id, "Buyer marked the payment as sent. Seller: check your account, then release.");
      // One tap, no sign-in (Bobby, Dec 18): the seller's alert is the signed approval request itself.
      // A request the seller already has, or any reason one can't be made, falls back to the plain alert.
      const paidLine = `💵 The buyer says they sent $${Number(t.fiat_amount).toFixed(2)} by ${escapeHtml(t.payment_method)}. Check your account, then release ${t.crypto_amount} ${t.asset}.`;
      const { p2pReleaseAttempts } = await engine();
      let note = "";
      let asked = false;
      try {
        const live = (await p2pReleaseAttempts(t.id)).some((a) => a.status === "pending" || a.status === "approved");
        // Each seller's own choice, off until they switch it on with a fresh code.
        const { data: choice } = await db.from("p2p_profiles").select("one_tap_release").eq("user_id", t.seller_id).maybeSingle();
        if (!choice?.one_tap_release) note = "\nWant to approve from Telegram next time, with no sign-in? Switch on one-tap approval in Account → P2P trading.";
        else if (!live) {
          const r = await releaseTrade(t.id, t.seller_id, undefined, true);
          asked = r.needsTap;
          if (!r.needsTap) note = "\nEnter your Seeds PIN on the trade page to release.";
        }
      } catch (e) {
        note = `\nOne-tap approval isn't available for this trade: ${escapeHtml(e instanceof Error ? e.message : "try the trade page")}`;
      }
      if (!asked) await p2pAlert(t.seller_id, t.id, paidLine + note);
    } else if (data.action === "cancel") {
      if (t.status !== "open" && !(t.status === "paid" && me === t.seller_id))
        throw new Error("This trade can't be cancelled now — open a dispute instead");
      if (t.status === "paid" && me === t.seller_id) throw new Error("Buyer says they paid — open a dispute instead");
      const resolution = me === t.buyer_id ? "buyer_cancelled" : "seller_cancelled";
      // The same trade-wide lock used by sending: no cancellation once a release is claimed or recorded.
      const { data: moved, error: cancelError } = await db.rpc("cancel_p2p_trade", { _trade: t.id, _actor: me, _resolution: resolution });
      if (cancelError) throw new Error(cancelError.message);
      if (!moved) return { ok: true };
      const { cancelApprovals } = await import("@/lib/pocket-send/approvals.server");
      await cancelApprovals({ purpose: "p2p_release", refId: t.id }, "The trade was cancelled.");
      await systemMessage(t.id, `Trade cancelled by the ${me === t.buyer_id ? "buyer" : "seller"}. Coins unreserved.`);
      await p2pAlert(me === t.buyer_id ? t.seller_id : t.buyer_id, t.id, `❌ The ${me === t.buyer_id ? "buyer" : "seller"} cancelled the ${t.crypto_amount} ${t.asset} trade.`);
    } else if (data.action === "release") {
      if (me !== t.seller_id) throw new Error("Only the seller can release");
      return await releaseTrade(t.id, me);
    } else {
      if (!["open", "paid"].includes(t.status)) throw new Error("Nothing to dispute");
      if (me === t.buyer_id && t.status !== "paid") throw new Error("Mark the trade paid before opening a dispute");
      const { data: moved } = await db
        .from("p2p_trades")
        .update({ status: "disputed", dispute_reason: data.reason ?? "", disputed_by: me })
        .eq("id", t.id)
        .eq("status", t.status)
        .select("id");
      if (!moved?.length) return { ok: true };
      await systemMessage(
        t.id,
        "Dispute opened. Coins stay reserved. Upload your proof (receipts, screenshots) in the chat — the community jury and Seeds admins will review.",
      );
      await p2pAlert(me === t.buyer_id ? t.seller_id : t.buyer_id, t.id, `⚖️ A dispute was opened: ${escapeHtml(data.reason || "no reason given")}. Upload your proof in the trade chat.`);
    }
    return { ok: true };
  });

export const leaveFeedback = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z.object({ id: z.string().uuid(), positive: z.boolean(), comment: z.string().max(400) }).parse(i),
  )
  .handler(async ({ data, context }) => {
    const { db, t } = await loadForParty(data.id, context.userId, context.supabase, context.claims);
    if (!["released", "cancelled"].includes(t.status)) throw new Error("Feedback opens once the trade ends");
    const to = context.userId === t.seller_id ? t.buyer_id : t.seller_id;
    const { error } = await db.from("p2p_feedback").insert({
      trade_id: t.id,
      from_id: context.userId,
      to_id: to,
      positive: data.positive,
      comment: data.comment,
    });
    if (error) throw new Error(error.code === "23505" ? "You already left feedback" : error.message);
    return { ok: true };
  });

/* --------------------------------- disputes -------------------------------- */

export const listDisputes = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = await admin();
    const me = context.userId;
    const [{ count }, isAdm] = await Promise.all([
      db.from("p2p_trades").select("id", { count: "exact", head: true }).or(`seller_id.eq.${me},buyer_id.eq.${me}`).eq("status", "released"),
      isAdmin(context.supabase, me, context.claims),
    ]);
    const eligible = isAdm || (count ?? 0) >= 3;
    const { data: ds } = await db
      .from("p2p_trades")
      .select("id, seller_id, buyer_id, asset, crypto_amount, fiat_amount, payment_method, buyer_address, dispute_reason, disputed_by, flagged_reason, created_at, paid_at")
      .eq("status", "disputed")
      .order("created_at");
    const ids = (ds ?? []).map((d) => d.id);
    const [{ data: votes }, { data: msgs }, { data: approvals }] = await Promise.all([
      ids.length ? db.from("p2p_dispute_votes").select("trade_id, voter_id, vote, note").in("trade_id", ids) : Promise.resolve({ data: [] as any[] }),
      ids.length ? db.from("p2p_messages").select("trade_id, sender_id, body, created_at").in("trade_id", ids).order("created_at") : Promise.resolve({ data: [] as any[] }),
      ids.length ? db.from("send_approvals").select("id, ref_id, status, txid, error, meta").eq("purpose", "p2p_release").in("ref_id", ids).order("created_at", { ascending: false }) : Promise.resolve({ data: [] as any[] }),
    ]);
    const names = await namesFor((ds ?? []).flatMap((d) => [d.seller_id, d.buyer_id]));
    return {
      eligible,
      isAdmin: isAdm,
      completedTrades: count ?? 0,
      disputes: (ds ?? [])
        .filter((d) => d.seller_id !== me && d.buyer_id !== me)
        .map((d) => {
          const v = (votes ?? []).filter((x) => x.trade_id === d.id);
          return {
            id: d.id,
            seller: names[d.seller_id],
            buyer: names[d.buyer_id],
            openedBy: d.disputed_by === d.buyer_id ? "buyer" : "seller",
            asset: d.asset,
            crypto: Number(d.crypto_amount),
            fiat: Number(d.fiat_amount),
            method: d.payment_method,
            buyerAddress: isAdm ? d.buyer_address : null,
            emergencyRelease: isAdm ? p2pEmergencyState((approvals ?? []).filter((a) => a.ref_id === d.id)) : null,
            reason: d.dispute_reason,
            flagged: d.flagged_reason,
            paidAt: d.paid_at,
            release: v.filter((x) => x.vote === "release").length,
            refund: v.filter((x) => x.vote === "refund").length,
            myVote: v.find((x) => x.voter_id === me)?.vote ?? null,
            notes: isAdm ? v.map((x) => ({ vote: x.vote, note: x.note })) : [],
            chat: eligible
              ? (msgs ?? [])
                  .filter((m) => m.trade_id === d.id)
                  .map((m) => ({
                    who: m.sender_id === null ? "Seeds" : m.sender_id === d.seller_id ? "Seller" : "Buyer",
                    body: m.body,
                    at: m.created_at,
                  }))
              : [],
          };
        }),
    };
  });

export const voteDispute = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z.object({ id: z.string().uuid(), vote: z.enum(["release", "refund"]), note: z.string().max(500) }).parse(i),
  )
  .handler(async ({ data, context }) => {
    const db = await admin();
    const me = context.userId;
    const { data: t } = await db.from("p2p_trades").select("seller_id, buyer_id, status").eq("id", data.id).maybeSingle();
    if (!t || t.status !== "disputed") throw new Error("Dispute is closed");
    if (t.seller_id === me || t.buyer_id === me) throw new Error("You can't judge your own trade");
    const [{ count }, isAdm] = await Promise.all([
      db.from("p2p_trades").select("id", { count: "exact", head: true }).or(`seller_id.eq.${me},buyer_id.eq.${me}`).eq("status", "released"),
      isAdmin(context.supabase, me, context.claims),
    ]);
    if (!isAdm && (count ?? 0) < 3) throw new Error("Jurors need 3 completed P2P trades");
    const { error } = await db
      .from("p2p_dispute_votes")
      .upsert({ trade_id: data.id, voter_id: me, vote: data.vote, note: data.note }, { onConflict: "trade_id,voter_id" });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Emergency recovery only: the signed session must prove a code entered for this ruling. */
export const forceReleaseDispute = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ id: z.string().uuid(), forSeller: z.boolean() }).parse(i))
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const nowSec = Math.floor(Date.now() / 1000);
    const problem = p2pEmergencyCodeProblem(context.claims as never, nowSec);
    if (problem) throw new Error(problem);
    const { newestTotpTimestampSec } = await import("./two-factor");
    const proofAt = newestTotpTimestampSec(context.claims as never);
    if (proofAt == null) throw new Error("Enter a new authenticator code for this emergency release.");
    return (await engine()).forceP2pRelease(data.id, context.userId, new Date(proofAt * 1000).toISOString(), data.forSeller);
  });

/** Audit MR1: one admin with a fresh code may restart a mirrored conversion the bridge refunded. */
export const retryMirrorConversion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const problem = p2pEmergencyCodeProblem(context.claims as never, Math.floor(Date.now() / 1000));
    if (problem) throw new Error(problem);
    const { retryP2pMirrorConversion } = await import("./p2p-mirror.server");
    return retryP2pMirrorConversion(data.id, context.userId);
  });

export const resolveDispute = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z
      .discriminatedUnion("outcome", [
        z.object({ id: z.string().uuid(), outcome: z.literal("refund") }),
        z.object({ id: z.string().uuid(), outcome: z.literal("release"), forSeller: z.boolean() }),
      ])
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const db = await admin();
    const { releaseTrade, systemMessage } = await engine();
    if (data.outcome === "release") {
      // Audit SC1: the admin states whom the release was for, on the trade itself, before it goes out.
      const { error: rulingError } = await db
        .from("p2p_trades")
        .update({ release_for_seller: data.forSeller })
        .eq("id", data.id)
        .eq("status", "disputed");
      if (rulingError) throw new Error(rulingError.message);
      return await releaseTrade(data.id, context.userId, "release_by_arbitration");
    }
    const { data: moved, error: cancelError } = await db.rpc("cancel_p2p_trade", {
      _trade: data.id,
      _actor: context.userId,
      _resolution: "refund_by_arbitration",
    });
    if (cancelError) throw new Error(cancelError.message);
    if (!moved) throw new Error("This dispute already has a release ruling or is closed. No cancellation was made.");
    await systemMessage(data.id, "Arbitration ruled for the seller: trade cancelled, coins stay with the seller.");
    const { cancelApprovals } = await import("@/lib/pocket-send/approvals.server");
    await cancelApprovals({ purpose: "p2p_release", refId: data.id }, "The dispute was ruled for the seller; the trade was cancelled.");
    const { data: rt } = await db.from("p2p_trades").select("seller_id, buyer_id").eq("id", data.id).maybeSingle();
    if (rt) {
      const { p2pAlert } = await engine();
      await Promise.all([
        p2pAlert(rt.seller_id, data.id, "⚖️ Dispute ruled in your favor — trade cancelled, your coins stay with you."),
        p2pAlert(rt.buyer_id, data.id, "⚖️ Dispute ruled for the seller — the trade was cancelled."),
      ]);
    }
    return { ok: true };
  });

/* ------------------------------ trust & safety ----------------------------- */

async function userByHandle(handle: string) {
  const db = await admin();
  const { data } = await db.from("p2p_profiles").select("user_id").ilike("handle", handle).maybeSingle();
  return data?.user_id ?? null;
}

/** Block (or unblock) another trader — neither of you can open trades with the other. */
export const blockTrader = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z.object({ tradeId: z.string().uuid().optional(), userId: z.string().uuid().optional(), handle: z.string().max(40).optional(), unblock: z.boolean().optional() }).parse(i),
  )
  .handler(async ({ data, context }) => {
    const db = await admin();
    let target = data.userId ?? (data.handle ? await userByHandle(data.handle) : null);
    if (!target && data.tradeId) {
      const { t } = await loadForParty(data.tradeId, context.userId, context.supabase, context.claims);
      target = t.seller_id === context.userId ? t.buyer_id : t.seller_id;
    }
    if (!target || target === context.userId) throw new Error("Trader not found");
    if (data.unblock) {
      await db.from("p2p_blocks").delete().eq("blocker_id", context.userId).eq("blocked_id", target);
    } else {
      await db.from("p2p_blocks").upsert({ blocker_id: context.userId, blocked_id: target });
    }
    return { ok: true };
  });

/** Report a trader to Seeds admins. */
export const reportTrader = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) =>
    z.object({ tradeId: z.string().uuid().optional(), handle: z.string().max(40).optional(), reason: z.string().trim().min(5).max(1000) }).parse(i),
  )
  .handler(async ({ data, context }) => {
    const db = await admin();
    let target = data.handle ? await userByHandle(data.handle) : null;
    if (data.tradeId) {
      const { t } = await loadForParty(data.tradeId, context.userId, context.supabase, context.claims);
      target = t.seller_id === context.userId ? t.buyer_id : t.seller_id;
    }
    if (!target || target === context.userId) throw new Error("Trader not found");
    const { error } = await db.from("p2p_reports").insert({
      reporter_id: context.userId,
      reported_id: target,
      trade_id: data.tradeId ?? null,
      reason: data.reason,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Admin queue of open reports. */
export const listP2pReports = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context as never);
    const db = await admin();
    const { data } = await db.from("p2p_reports").select("*").eq("status", "open").order("created_at", { ascending: false }).limit(100);
    const names = await namesFor((data ?? []).flatMap((r) => [r.reporter_id, r.reported_id]));
    return (data ?? []).map((r) => ({ id: r.id, by: names[r.reporter_id], against: names[r.reported_id], tradeId: r.trade_id, reason: r.reason, at: r.created_at }));
  });

export const closeP2pReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const db = await admin();
    await db.from("p2p_reports").update({ status: "closed" }).eq("id", data.id);
    return { ok: true };
  });
