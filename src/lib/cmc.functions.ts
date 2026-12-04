import { createServerFn } from "@tanstack/react-start";

/** Public reference prices from CoinMarketCap for the assets Seeds supports (one shared copy a minute). */
export const getReferencePrices = createServerFn({ method: "GET" }).handler(async () => {
  const { fetchQuotes, TRACKED } = await import("./cmc.server");
  const { shared } = await import("./cache/shared-cache.server");
  const { CACHE_TIMES } = await import("./cache/shared-cache-rules");
  return shared("cmc:quotes:v2", { ...CACHE_TIMES.referencePrices, good: (q) => q.online }, () => fetchQuotes(TRACKED));
});

/** Live CMC-compatible market summary for all configured pairs (one shared copy every few seconds). */
export const getCmcSummary = createServerFn({ method: "GET" }).handler(async () => {
  const { sharedSummary } = await import("./cmc-api.server");
  return sharedSummary();
});

/** Homepage 24h volume: dollar value of settled trades only, across all Seeds order books. */
export const getSettledVolume24h = createServerFn({ method: "GET" }).handler(async () => {
  const { fetchSettledVolume24h } = await import("./settled-volume.server");
  const { shared } = await import("./cache/shared-cache.server");
  const { CACHE_TIMES } = await import("./cache/shared-cache-rules");
  return shared("home:settled-volume-24h", CACHE_TIMES.summary, fetchSettledVolume24h);
});
