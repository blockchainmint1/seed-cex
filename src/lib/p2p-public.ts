/**
 * What partner apps may read about a marketplace ad (pure, tested; no I/O).
 * An allow-list: only the fields named here ever leave Seeds, so a new field on
 * the internal offer can't leak by accident. Never a member id, email, wallet
 * address, balance, terms text or last-seen time.
 */
import { IP_LIMITS } from "./ip-rate";
import { P2P_ASSETS, P2P_ASSET_IDS, PAYMENT_METHODS, type P2pAsset } from "./p2p-config";
import { OUTSIDE_DELIVERY_ASSET, p2pReturnPath } from "./p2p-deliver";
import { normalizePostalCode, postalCodeProblem } from "./p2p-location";

export const PUBLIC_HANDLE = /^[A-Za-z0-9_.-]{1,40}$/;
/** Links handed to outside apps always point at the live site, whatever host answered the request. */
export const SEEDS_ORIGIN = "https://seeds.honest.money";
export const P2P_FEED_CACHE_SECONDS = 60;
export const P2P_FEED_MAX_ROWS = 200;

export type PublicOffer = {
  id: string;
  asset: string;
  side: "sell" | "buy";
  price: number;
  feePct: number;
  minFiat: number;
  maxFiat: number;
  methods: string[];
  /** Opens this ad on Seeds. An app adds its buyer's address with `to` (see p2pBuyUrl). */
  url: string;
  /** Every Seeds P2P ad is priced and paid in US dollars. */
  currency: "USD";
  /** Minutes the buyer has to pay once a trade opens. */
  payWindowMinutes: number;
  /** What the seller asks of the other side. A "new buyer" has fewer than 3 finished trades on Seeds. */
  buyerRules: {
    /** Finished trades the other side must already have; 0 = first-time traders welcome. */
    minTrades: number;
    newBuyersAllowed: boolean;
    /** Most a new buyer may spend in one trade, or null when the seller sets no extra cap. */
    newBuyerMaxFiat: number | null;
  };
  seller: {
    handle: string;
    online: boolean;
    /** Optional public meeting region supplied by the seller; not a verified address. */
    postalCode: string | null;
    trades: number;
    score: number;
    url: string;
    /** Share of this seller's finished trades that ended in a release, 0–100. */
    completionPct: number;
    feedback: { positive: number; negative: number; positivePct: number | null };
    /** Average minutes from "buyer paid" to coins released; null until the seller has a finished trade. */
    avgReleaseMinutes: number | null;
    /** Average minutes for the seller to first open a new trade; null with no history. */
    avgResponseMinutes: number | null;
    /** Times Seeds flagged a trade because the seller's coins were no longer there. */
    fundFlags: number;
  };
};

/** Finished trades below which a buyer counts as new (same number openTrade uses). */
export const NEW_BUYER_TRADES = 3;

type OfferIn = {
  id: string;
  asset: string;
  side: "sell" | "buy";
  price: number;
  feePct: number;
  minFiat: number;
  maxFiat: number;
  methods: unknown;
  windowMinutes?: number | undefined;
  newBuyerMax?: number | undefined;
  minTrades?: number | undefined;
  seller: {
    handle?: string | undefined;
    hasProfile: boolean;
    online: boolean;
    postalCode?: string | null | undefined;
    stats?: {
      trades: number;
      score: number;
      completionRate?: number | undefined;
      positive?: number | undefined;
      negative?: number | undefined;
      avgReleaseMin?: number | null | undefined;
      avgResponseMin?: number | null | undefined;
      flags?: number | undefined;
    } | undefined;
  };
};

const num = (n: number) => (Number.isFinite(n) ? n : NaN);
const count = (n: number | undefined) => (Number.isFinite(n) && n! > 0 ? Math.trunc(n!) : 0);
const minutes = (n: number | null | undefined) => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n * 10) / 10 : null);

/** Null when the ad has no public seller page or a value that can't be shown. */
export function publicOffer(o: OfferIn): PublicOffer | null {
  const handle = o.seller.handle ?? "";
  if (!o.seller.hasProfile || !PUBLIC_HANDLE.test(handle)) return null;
  const price = num(o.price), feePct = num(o.feePct), minFiat = num(o.minFiat), maxFiat = num(o.maxFiat);
  if (!(price > 0) || !(feePct >= 0) || !(minFiat >= 0) || !(maxFiat > 0) || maxFiat < minFiat) return null;
  const methods = (Array.isArray(o.methods) ? o.methods : [])
    .filter((m): m is string => typeof m === "string")
    .map((m) => m.trim().slice(0, 60))
    .filter(Boolean)
    .slice(0, 12);
  const id = String(o.id).slice(0, 80);
  const st = o.seller.stats;
  const positive = count(st?.positive), negative = count(st?.negative);
  const minTrades = count(o.minTrades);
  const newBuyerMax = o.side === "sell" && Number.isFinite(o.newBuyerMax) && o.newBuyerMax! > 0 ? o.newBuyerMax! : null;
  const postalCode = typeof o.seller.postalCode === "string" && o.seller.postalCode.trim() && !postalCodeProblem(o.seller.postalCode)
    ? normalizePostalCode(o.seller.postalCode)
    : null;
  return {
    id,
    asset: o.asset,
    side: o.side,
    price,
    feePct,
    minFiat,
    maxFiat,
    methods,
    url: p2pBuyUrl({ asset: o.asset, offer: id }),
    currency: "USD",
    payWindowMinutes: count(o.windowMinutes),
    buyerRules: { minTrades, newBuyersAllowed: minTrades === 0, newBuyerMaxFiat: newBuyerMax },
    seller: {
      handle,
      url: `${SEEDS_ORIGIN}/p2p/seller/${encodeURIComponent(handle)}`,
      online: Boolean(o.seller.online),
      postalCode,
      trades: Math.max(0, Math.trunc(o.seller.stats?.trades ?? 0)),
      score: Math.min(100, Math.max(0, o.seller.stats?.score ?? 0)),
      completionPct: Math.round(Math.min(1, Math.max(0, st?.completionRate ?? 1)) * 100),
      feedback: { positive, negative, positivePct: positive + negative ? Math.round((positive / (positive + negative)) * 100) : null },
      avgReleaseMinutes: minutes(st?.avgReleaseMin),
      avgResponseMinutes: minutes(st?.avgResponseMin),
      fundFlags: count(st?.flags),
    },
  };
}

/**
 * The link an outside app sends its buyer to. Built only on the Seeds address; a malformed
 * ad id, address or app key is left out rather than passed on (rules: p2p-deliver.ts).
 */
export function p2pBuyUrl(p: { asset?: string | undefined; offer?: string | undefined; to?: string | undefined; app?: string | undefined }): string {
  const asset = P2P_ASSET_IDS.find((a) => a === p.asset?.toUpperCase());
  return SEEDS_ORIGIN + p2pReturnPath({ ...p, asset });
}

export type OffersQuery = {
  side: "sell" | "buy";
  asset?: P2pAsset;
  method?: string;
  amount?: number;
  onlineOnly: boolean;
  limit: number;
  where: OfferWhere;
};

/** Filters applied to the finished public rows, so an app can never filter on a field it cannot see. */
export type OfferWhere = {
  minScore?: number;
  minSellerTrades?: number;
  minFeedbackPct?: number;
  minCompletionPct?: number;
  maxReleaseMinutes?: number;
  maxResponseMinutes?: number;
  maxFeePct?: number;
  maxPrice?: number;
  newBuyers?: boolean;
  buyerTrades?: number;
};

const NUMBER_FILTERS: { key: keyof OfferWhere & string; max: number; whole?: boolean }[] = [
  { key: "minScore", max: 100 },
  { key: "minSellerTrades", max: 1_000_000, whole: true },
  { key: "minFeedbackPct", max: 100 },
  { key: "minCompletionPct", max: 100 },
  { key: "maxReleaseMinutes", max: 100_000 },
  { key: "maxResponseMinutes", max: 100_000 },
  { key: "maxFeePct", max: 100 },
  { key: "maxPrice", max: 100_000_000 },
  { key: "buyerTrades", max: 1_000_000, whole: true },
];

export const P2P_FILTERS = ["asset", "side", "currency", "method", "amount", "online", "limit", ...NUMBER_FILTERS.map((f) => f.key), "newBuyers"];

/**
 * Keeps the ads that meet every asked-for condition. A seller with no history yet has no
 * average time or feedback percentage, so a filter on those leaves them out rather than guess.
 */
export function filterPublicOffers(list: PublicOffer[], w: OfferWhere, amount?: number): PublicOffer[] {
  const atLeast = (v: number | null, min: number | undefined) => min === undefined || (v !== null && v >= min);
  const atMost = (v: number | null, max: number | undefined) => max === undefined || (v !== null && v <= max);
  return list.filter((o) => {
    const s = o.seller, r = o.buyerRules;
    if (!atLeast(s.score, w.minScore) || !atLeast(s.trades, w.minSellerTrades)) return false;
    if (!atLeast(s.feedback.positivePct, w.minFeedbackPct) || !atLeast(s.completionPct, w.minCompletionPct)) return false;
    if (!atMost(s.avgReleaseMinutes, w.maxReleaseMinutes) || !atMost(s.avgResponseMinutes, w.maxResponseMinutes)) return false;
    if (!atMost(o.feePct, w.maxFeePct) || !atMost(o.price, w.maxPrice)) return false;
    if (w.newBuyers !== undefined && r.newBuyersAllowed !== w.newBuyers) return false;
    if (w.buyerTrades !== undefined) {
      if (r.minTrades > w.buyerTrades) return false;
      if (amount !== undefined && w.buyerTrades < NEW_BUYER_TRADES && r.newBuyerMaxFiat !== null && amount > r.newBuyerMaxFiat) return false;
    }
    return true;
  });
}

/** Reads the seller-list filters. Anything unrecognised is refused with a reason, never guessed. */
export function parseOffersQuery(q: URLSearchParams): { ok: true; query: OffersQuery } | { ok: false; error: string } {
  const side = (q.get("side") ?? "sell").toLowerCase();
  if (side !== "sell" && side !== "buy") return { ok: false, error: "side must be sell or buy" };
  const query: OffersQuery = { side, onlineOnly: false, limit: P2P_FEED_MAX_ROWS, where: {} };

  const rawCurrency = q.get("currency");
  if (rawCurrency && rawCurrency.toUpperCase() !== "USD") return { ok: false, error: "Seeds P2P ads are in USD only" };
  for (const f of NUMBER_FILTERS) {
    const raw = q.get(f.key);
    if (!raw) continue;
    const n = Number(raw);
    if (!(f.whole ? /^\d{1,7}$/ : /^\d{1,9}(\.\d{1,8})?$/).test(raw) || n > f.max) return { ok: false, error: `${f.key} must be a number from 0 to ${f.max}` };
    (query.where as Record<string, number>)[f.key] = n;
  }
  const rawNew = q.get("newBuyers");
  if (rawNew) {
    if (rawNew !== "true" && rawNew !== "false") return { ok: false, error: "newBuyers must be true or false" };
    query.where.newBuyers = rawNew === "true";
  }

  const rawAsset = q.get("asset");
  if (rawAsset) {
    const asset = P2P_ASSET_IDS.find((a) => a === rawAsset.toUpperCase());
    if (!asset) return { ok: false, error: "Unknown asset" };
    query.asset = asset;
  }
  const rawMethod = q.get("method");
  if (rawMethod) {
    // Sellers may name their own methods, so any plain name is accepted; common ones match in any letter case.
    const typed = rawMethod.trim();
    if (!/^[A-Za-z0-9 ()&+.-]{1,60}$/.test(typed)) return { ok: false, error: "method must be a plain payment method name" };
    query.method = PAYMENT_METHODS.find((m) => m.toLowerCase() === typed.toLowerCase()) ?? typed;
  }
  const rawAmount = q.get("amount");
  if (rawAmount) {
    const amount = Number(rawAmount);
    if (!/^\d{1,8}(\.\d{1,2})?$/.test(rawAmount) || !(amount > 0)) return { ok: false, error: "amount must be a dollar amount above 0" };
    query.amount = amount;
  }
  const rawOnline = q.get("online");
  if (rawOnline) {
    if (rawOnline !== "true" && rawOnline !== "false") return { ok: false, error: "online must be true or false" };
    query.onlineOnly = rawOnline === "true";
  }
  const rawLimit = q.get("limit");
  if (rawLimit) {
    const limit = Number(rawLimit);
    if (!/^\d{1,3}$/.test(rawLimit) || limit < 1 || limit > P2P_FEED_MAX_ROWS) return { ok: false, error: `limit must be 1 to ${P2P_FEED_MAX_ROWS}` };
    query.limit = limit;
  }
  return { ok: true, query };
}

/** What an outside app needs to know before it shows sellers or builds a link. No member data. */
export function publicP2pInfo() {
  return {
    marketplace: "Seeds P2P",
    custody: "non-custodial",
    docs: `${SEEDS_ORIGIN}/api#p2p`,
    assets: P2P_ASSET_IDS.map((asset) => ({
      asset,
      name: P2P_ASSETS[asset].name,
      /** True when a buyer may have the coins delivered to an address outside Seeds. */
      outsideDelivery: asset === OUTSIDE_DELIVERY_ASSET,
    })),
    sides: ["sell", "buy"],
    currencies: ["USD"],
    /** A buyer with fewer finished Seeds trades than this counts as new. */
    newBuyerTrades: NEW_BUYER_TRADES,
    /** The common ones. Sellers may also name their own; filter by the exact name shown in an ad. */
    paymentMethods: [...PAYMENT_METHODS],
    offers: {
      url: `${SEEDS_ORIGIN}/api/public/v1/p2p/offers`,
      filters: P2P_FILTERS,
      cacheSeconds: P2P_FEED_CACHE_SECONDS,
      maxRows: P2P_FEED_MAX_ROWS,
    },
    rateLimit: { requestsPerMinute: IP_LIMITS.p2pFeed, per: "connection" },
    buyLink: {
      url: `${SEEDS_ORIGIN}/p2p`,
      params: {
        asset: "Coin to show, for example TSD",
        offer: "An ad id from the offers list; that ad opens",
        to: `The buyer's own ${OUTSIDE_DELIVERY_ASSET} address, for delivery outside Seeds (${OUTSIDE_DELIVERY_ASSET} sell ads only)`,
        app: "Your app's short key: 2 to 20 lowercase letters, digits or hyphens. Saved as an unverified note, never shown",
      },
      example: p2pBuyUrl({ asset: OUTSIDE_DELIVERY_ASSET, offer: "3f2b8c1e-9a4d-4c7b-8e21-5d6f7a8b9c0d", to: "TtPq1FmqHKduk2qDtk67v62KT1itPfjvQo", app: "my-wallet" }),
    },
  };
}
