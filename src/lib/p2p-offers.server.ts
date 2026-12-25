/**
 * The marketplace offer list (server-only). One builder feeds the /p2p page and the
 * public partner feed (/api/public/p2p/offers), so both always show the same rows.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { onlineNow, type P2pAsset } from "@/lib/p2p-config";
import { offerRange } from "@/lib/p2p-range";
import { mirrorAvailableUsdc, P2P_MIRROR_CUSHION_BPS, p2pMirrorOpenTo, p2pMirrorStage } from "./p2p-mirror";
import { effectivePrice, rankOf, refreshOffer, statsFor } from "./p2p.server";
import { minerFromStatus } from "./ignite-classes";
import { shared } from "./cache/shared-cache.server";
import { MINER_BADGE_DOWN_MS, MINER_BADGE_FETCH_MS, MINER_BADGE_WAIT_MS, minerLookupPaused } from "./p2p-miner-badge";
import { locationMatches, publicLocation } from "./p2p-location";

const HME_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** After a failed Honest.Money lookup, badges are skipped for this long instead of asking again (audit MB1). */
let minerLookupDownUntil = 0;

/**
 * Badges for a list page: never holds the page for more than MINER_BADGE_WAIT_MS.
 * A slow answer still fills the cache for the next load; a failed one is not retried for two minutes.
 */
export async function minerBadgesQuick(members: { id: string; hm_member_id: string | null }[]): Promise<Set<string>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Set<string>>((resolve) => { timer = setTimeout(() => resolve(new Set<string>()), MINER_BADGE_WAIT_MS); });
  try {
    return await Promise.race([minerBadgesFor(members), late]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Public yes/no miner badges only. Hash amounts never leave Honest.Money's answer or enter the cache. */
export async function minerBadgesFor(members: { id: string; hm_member_id: string | null }[]): Promise<Set<string>> {
  const clean = [...new Map(members.filter((m) => m.hm_member_id && HME_ID.test(m.hm_member_id)).map((m) => [m.id, m])).values()];
  if (!clean.length) return new Set<string>();
  if (minerLookupPaused(Date.now(), minerLookupDownUntil)) return new Set<string>();
  try {
    const ids = await shared<string[]>(
      `p2p-miner-badges:${clean.map((m) => m.id).sort().join(",")}`,
      { freshMs: 5 * 60_000, maxStaleMs: 60 * 60_000 },
      async () => {
        const miners = new Set<string>();
        // Sequential groups stay within the worker's outbound-request limit.
        for (let i = 0; i < clean.length; i += 10) {
          const chunk = clean.slice(i, i + 10);
          const { signedHmeHeaders } = await import("./hme-auth.server");
          const body = JSON.stringify({ members: chunk.map((m) => m.hm_member_id) });
          const res = await fetch("https://honest.money/api/public/hme/members/mining", {
            method: "POST", headers: await signedHmeHeaders(body), redirect: "manual", body, signal: AbortSignal.timeout(MINER_BADGE_FETCH_MS),
          });
          if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) throw new Error("Honest.Money miner check unavailable");
          const answer: unknown = await res.json();
          const a = answer as { ok?: unknown; results?: unknown } | null;
          if (!a || a.ok !== true || !Array.isArray(a.results)) throw new Error("Honest.Money miner check gave an invalid answer");
          for (const m of chunk) if (minerFromStatus(m.hm_member_id!, answer) === "miner") miners.add(m.id);
        }
        return [...miners];
      },
    );
    return new Set(ids);
  } catch (e) {
    minerLookupDownUntil = Date.now() + MINER_BADGE_DOWN_MS;
    console.warn("[p2p] miner badge lookup failed", e instanceof Error ? e.message : e);
    return new Set<string>();
  }
}

export async function namesFor(ids: string[]) {
  const db = supabaseAdmin;
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return {} as Record<string, string>;
  const [{ data: p2p }, { data: prof }] = await Promise.all([
    db.from("p2p_profiles").select("user_id, handle").in("user_id", uniq),
    db.from("profiles").select("id, display_name").in("id", uniq),
  ]);
  const out: Record<string, string> = {};
  for (const id of uniq) {
    out[id] =
      p2p?.find((p) => p.user_id === id)?.handle ??
      prof?.find((p) => p.id === id)?.display_name ??
      "anon";
  }
  return out;
}

export type MarketOffersInput = {
  side: "sell" | "buy";
  asset?: P2pAsset | undefined;
  method?: string | undefined;
  amount?: number | undefined;
  region?: string | undefined;
  onlineOnly?: boolean | undefined;
};

export async function marketOffers(data: MarketOffersInput, viewer?: { earlyAccess: boolean }) {
  const db = supabaseAdmin;
  // USDC payout rows: for everyone when the path is open; in its early-access stage only for an
  // early-access viewer, and only on early-access sellers' listings (both sides must be allowed to trade).
  const mirrorStage = p2pMirrorStage();
  const showMirror = mirrorStage === "open" || (mirrorStage === "testers" && viewer?.earlyAccess === true);
  let q = db
    .from("p2p_offers")
    .select("id, seller_id, side, asset, mirror_usdc, price, price_mode, margin_pct, fee_pct, min_fiat, max_fiat, payment_methods, terms, window_minutes, verified_balance, verified_at, new_buyer_max_fiat, min_counterparty_trades")
    .eq("active", true)
    .eq("side", data.side)
    .limit(200);
  if (data.asset === "USDC" && showMirror) q = q.in("asset", ["USDC", "TSD"]);
  else if (data.asset) q = q.eq("asset", data.asset);
  if (data.method) q = q.contains("payment_methods", [data.method]);
  const { data: offers } = await q;
  let rows = offers ?? [];

  const owners = [...new Set(rows.map((o) => o.seller_id))];
  const mirrorSellers = showMirror && mirrorStage === "testers"
    ? await (await import("@/lib/paths/access.server")).earlyAccessAmong(rows.filter((o) => o.mirror_usdc).map((o) => o.seller_id))
    : null;
  const { data: profs } = owners.length
    ? await db.from("p2p_profiles").select("user_id, away, last_seen_at, handle, country, location, postal_code").in("user_id", owners)
    : { data: [] as { user_id: string; away: boolean; last_seen_at: string | null; handle: string; country: string | null; location: string; postal_code: string | null }[] };
  const { data: hme } = owners.length
    ? await db.from("profiles").select("id, hm_member_id, hm_status, trading_frozen_at").in("id", owners)
    : { data: [] as { id: string; hm_member_id: string | null; hm_status: string; trading_frozen_at: string | null }[] };
  const miners = await minerBadgesQuick(hme ?? []);
  const presence = (id: string) => {
    const p = profs?.find((x) => x.user_id === id);
    return { away: Boolean(p?.away), lastSeen: p?.last_seen_at ?? null, online: onlineNow(p?.last_seen_at) && !p?.away };
  };
  // Seller tool: ads auto-pause while the owner is set to Away.
  rows = rows.filter((o) => !presence(o.seller_id).away);
  // Local cash buyers can search country, legacy region text or any postal-code prefix.
  if (data.region) rows = rows.filter((o) => locationMatches(profs?.find((p) => p.user_id === o.seller_id), data.region!));
  // Ads of a trader on hold after a vanished trade payment don't show (audit #3 follow-up).
  const frozen = new Set((hme ?? []).filter((h) => h.trading_frozen_at).map((h) => h.id));
  rows = rows.filter((o) => !frozen.has(o.seller_id));
  // Only Seeds Pro members' offers show (Bobby, Dec 17 2026); the rule lives in billing/plans.ts.
  const { p2pListers } = await import("./billing/plans.server");
  const listers = await p2pListers(owners);
  rows = rows.filter((o) => listers.has(o.seller_id));

  const livePrice: Record<string, number> = {};
  await Promise.all(rows.map(async (o) => { livePrice[o.id] = await effectivePrice(o); }));
  if (data.side === "sell") {
    const stale = rows
      .filter((o) => !o.verified_at || Date.now() - new Date(o.verified_at).getTime() > 5 * 60_000)
      .slice(0, 8);
    await Promise.all(
      stale.map(async (o) => {
        const v = await refreshOffer(o.id).catch(() => null);
        if (v !== null) o.verified_balance = v;
      }),
    );
  }

  const stats = await statsFor(owners);
  const names = await namesFor(owners);
  let list = rows.flatMap((o) => {
    const price = livePrice[o.id];
    const verified = Number(o.verified_balance);
    const s = stats[o.seller_id];
    const pr = presence(o.seller_id);
    const h = hme?.find((x) => x.id === o.seller_id);
    const make = (asset: P2pAsset, available: number, mirrored: boolean) => {
      const availableUsd = data.side === "sell" ? available * price : Number(o.max_fiat);
      // Both labels use one TSD balance. The USDC label merely discounts the cushion.
      const range = offerRange({ side: data.side, minFiat: Number(o.min_fiat), maxFiat: Number(o.max_fiat), available, price });
      return {
        id: o.id,
        side: o.side as "sell" | "buy",
        asset,
        sourceAsset: o.asset as P2pAsset,
        mirrorUsdc: mirrored,
        reserveCushionBps: mirrored ? P2P_MIRROR_CUSHION_BPS : 0,
        price,
        priceMode: o.price_mode as "fixed" | "market",
        marginPct: Number(o.margin_pct),
        feePct: Number(o.fee_pct),
        minFiat: Number(o.min_fiat),
        maxFiat: range.max,
        methods: o.payment_methods,
        terms: o.terms,
        windowMinutes: o.window_minutes,
        fundsOk: verified > 0,
        newBuyerMax: Number(o.new_buyer_max_fiat),
        minTrades: o.min_counterparty_trades,
        seller: {
          handle: names[o.seller_id],
          /** True when the name is the seller's own marketplace handle, so /p2p/seller/{handle} opens. */
          hasProfile: Boolean(profs?.find((x) => x.user_id === o.seller_id)?.handle),
          location: publicLocation(profs?.find((x) => x.user_id === o.seller_id) ?? {}),
          postalCode: profs?.find((x) => x.user_id === o.seller_id)?.postal_code ?? null,
          stats: s,
          online: pr.online,
          lastSeen: pr.lastSeen,
          miner: miners.has(o.seller_id),
          hmeMember: Boolean(h?.hm_member_id) && h?.hm_status === "active",
        },
        rank: rankOf(s, availableUsd) + (pr.online ? 8 : 0),
      };
    };
    const out = [make(o.asset as P2pAsset, verified, false)];
    if (p2pMirrorOpenTo({ buyerEarlyAccess: viewer?.earlyAccess === true, sellerEarlyAccess: mirrorSellers?.has(o.seller_id) === true }, mirrorStage) && o.side === "sell" && o.asset === "TSD" && o.mirror_usdc && (!data.asset || data.asset === "USDC")) {
      out.push(make("USDC", mirrorAvailableUsdc(verified), true));
    }
    return out;
  });
  // A seller out of funds can't cover their own minimum: the shown max (clamped by funds) falls below it.
  list = list.filter((o) => o.maxFiat >= o.minFiat && o.maxFiat > 0);
  if (data.asset) list = list.filter((o) => o.asset === data.asset);
  if (data.onlineOnly) list = list.filter((o) => o.seller.online);
  if (data.amount) list = list.filter((o) => data.amount! >= o.minFiat && data.amount! <= o.maxFiat);
  list.sort((a, b) => b.rank - a.rank);
  return list;
}
