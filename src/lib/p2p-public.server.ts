/**
 * Answers for outside apps reading the P2P marketplace (server-only). The versioned
 * addresses under /api/public/v1/p2p and the first partner address /api/public/p2p/offers
 * all answer from here, so they can never drift apart.
 * Read-only: nothing is written, no caller is identified, and only publicOffer's fields leave.
 */
import { apiError, ERR, publicJson } from "@/lib/api/v1.server";
import { IP_LIMITS } from "@/lib/ip-rate";
import { ipAllowed } from "@/lib/ip-rate.server";
import { filterPublicOffers, P2P_FEED_CACHE_SECONDS, parseOffersQuery, publicOffer, publicP2pInfo } from "@/lib/p2p-public";

const tooMany = () => apiError(ERR.TOO_MANY_REQUESTS, "Too many requests from your connection. Wait a minute and try again.", 429);

export async function p2pOffersResponse(request: Request): Promise<Response> {
  if (!(await ipAllowed("p2p-feed", request.headers, IP_LIMITS.p2pFeed))) return tooMany();
  const parsed = parseOffersQuery(new URL(request.url).searchParams);
  if (!parsed.ok) return apiError(ERR.ILLEGAL_CHARS, parsed.error, 400);
  const { limit, where, ...filters } = parsed.query;
  try {
    const { marketOffers } = await import("@/lib/p2p-offers.server");
    const list = await marketOffers(filters);
    const offers = filterPublicOffers(list.map(publicOffer).filter((o) => o !== null), where, filters.amount).slice(0, limit);
    return publicJson({ offers }, P2P_FEED_CACHE_SECONDS);
  } catch (e) {
    console.error("public p2p offers failed", e);
    return apiError(ERR.UNKNOWN, "The seller list is unavailable right now", 503);
  }
}

export async function p2pInfoResponse(request: Request): Promise<Response> {
  if (!(await ipAllowed("p2p-feed", request.headers, IP_LIMITS.p2pFeed))) return tooMany();
  return publicJson(publicP2pInfo(), 300);
}
