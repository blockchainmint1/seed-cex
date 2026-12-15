/**
 * What partner apps may read about a marketplace ad (pure, tested; no I/O).
 * An allow-list: only the fields named here ever leave Seeds, so a new field on
 * the internal offer can't leak by accident. Never a member id, email, wallet
 * address, balance, terms text or last-seen time.
 */
export const PUBLIC_HANDLE = /^[A-Za-z0-9_.-]{1,40}$/;

export type PublicOffer = {
  id: string;
  asset: string;
  side: "sell" | "buy";
  price: number;
  feePct: number;
  minFiat: number;
  maxFiat: number;
  methods: string[];
  seller: { handle: string; online: boolean; trades: number; score: number };
};

type OfferIn = {
  id: string;
  asset: string;
  side: "sell" | "buy";
  price: number;
  feePct: number;
  minFiat: number;
  maxFiat: number;
  methods: unknown;
  seller: { handle?: string | undefined; hasProfile: boolean; online: boolean; stats?: { trades: number; score: number } | undefined };
};

const num = (n: number) => (Number.isFinite(n) ? n : NaN);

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
  return {
    id: String(o.id).slice(0, 80),
    asset: o.asset,
    side: o.side,
    price,
    feePct,
    minFiat,
    maxFiat,
    methods,
    seller: {
      handle,
      online: Boolean(o.seller.online),
      trades: Math.max(0, Math.trunc(o.seller.stats?.trades ?? 0)),
      score: Math.min(100, Math.max(0, o.seller.stats?.score ?? 0)),
    },
  };
}
