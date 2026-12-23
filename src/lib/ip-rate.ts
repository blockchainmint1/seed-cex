/**
 * Per-visitor rate limits for public, unauthenticated endpoints (pure, tested).
 * Audit 2026-11-19 M3/L3: the visit counter and the public quote lookups fan out to
 * the database, blockchain providers and THORNode/Maya/TSD Bridge on every call.
 */
export const IP_LIMITS = {
  /** Visit counter: page views per minute from one connection. */
  track: 60,
  /** Visit counter: page views per day under one browser session id. */
  trackPerSessionDay: 300,
  /** Public price lookups (swap quotes, TSD quotes, any-coin search/quote) per minute. */
  quote: 40,
  /** Market prices and charts read from THORChain, counted only when the cache misses. */
  chart: 60,
  /** Ad views and clicks per minute from one connection (a page shows at most five ads). */
  adEvent: 40,
  /** AWS alarm page: posts per minute from one connection that name Seeds' alarm topic (real alarms are a handful a day). */
  awsAlarm: 20,
  /** Signed-in pocket balance reads (EVM portfolio, ERC-20 tokens) per minute from one connection (audit T1). */
  pocketRead: 30,
  /** Public coin-balance lookups by address (TXC, TSD, LTC, ISK, BTC) per minute from one connection (audit UB1). Roomy on purpose: an account page makes several, and a class can share one wifi. */
  balance: 240,
  /** Public P2P seller list and marketplace details for outside apps, per minute from one connection (audit PF1). */
  p2pFeed: 60,
  /** Ignite "tell me about new classes" sign-ups per minute from one connection. */
  igniteInterest: 6,
  /** Clicks on links in Seeds emails counted per minute from one connection (the redirect itself is never refused). */
  emailClick: 30,
} as const;

/** Start of the current one-minute window. */
export function minuteWindow(nowMs: number): string {
  return new Date(Math.floor(nowMs / 60_000) * 60_000).toISOString();
}

/** True while this window's count (including this request) is within the limit. */
export function withinLimit(count: number, limit: number): boolean {
  return Number.isFinite(count) && count <= limit;
}

/**
 * The visitor's address from the request headers.
 * `trustedHeader` (setting SEEDS_CLIENT_IP_HEADER) names the one header this deployment's own proxy
 * writes, e.g. "x-forwarded-for" behind Caddy. Only that header is read then, and of a comma list
 * only the last entry (the one the proxy itself added), so a visitor can't pick their own address by
 * sending "cf-connecting-ip" or a made-up list. Unset = the hosted default, where the platform's
 * proxies overwrite the `fallback` headers.
 */
export function clientIpFrom(headers: Headers, trustedHeader: string | undefined, fallback: readonly string[]): string | null {
  const pick = (name: string, last: boolean) => {
    const parts = (headers.get(name) ?? "").split(",").map((v) => v.trim()).filter(Boolean);
    return (last ? parts[parts.length - 1] : parts[0]) ?? null;
  };
  const trusted = trustedHeader?.trim().toLowerCase();
  if (trusted) return pick(trusted, true);
  for (const name of fallback) {
    const ip = pick(name, false);
    if (ip) return ip;
  }
  return null;
}
