import { createServerFn } from "@tanstack/react-start";

/** Homepage "On Seeds" tile: dollar total of every linked wallet's latest daily snapshot (totals only). */
export const getPlatformBalanceTotal = createServerFn({ method: "GET" }).handler(async () => {
  const { fetchPlatformBalanceTotal } = await import("./total.server");
  const { shared } = await import("@/lib/cache/shared-cache.server");
  const { CACHE_TIMES } = await import("@/lib/cache/shared-cache-rules");
  return shared("home:platform-balance-total", CACHE_TIMES.summary, fetchPlatformBalanceTotal);
});
