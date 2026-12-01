import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

/** Public, display-only: Seeds book vs the wrapped coin's Uniswap pool. Shared 60 s copy; only a cache miss costs the caller allowance. */
export const getWrappedGap = createServerFn({ method: "GET" })
  .inputValidator((d: unknown) => z.object({ coin: z.enum(["TXC", "ISK", "ZCU"]) }).parse(d))
  .handler(async ({ data }) => {
    const { shared } = await import("@/lib/cache/shared-cache.server");
    const { CACHE_TIMES } = await import("@/lib/cache/shared-cache-rules");
    const { readWrappedGap } = await import("./gap.server");
    return shared(`wrapped-gap:${data.coin}`, { ...CACHE_TIMES.costQuotes, good: (g) => g.poolBuy != null }, async () => {
      const { requireIpAllowance } = await import("@/lib/ip-rate.server");
      const { IP_LIMITS } = await import("@/lib/ip-rate");
      await requireIpAllowance("quote", IP_LIMITS.quote);
      return readWrappedGap(data.coin);
    });
  });
