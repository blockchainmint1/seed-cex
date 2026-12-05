import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Public quote for TSD -> TXC through wTXC (IP-capped like other quotes). */
export const quoteWrappedBuySwap = createServerFn({ method: "POST" })
  .inputValidator((i: unknown) => z.object({ amount: z.string().regex(/^\d+(\.\d{1,8})?$/).max(30), direction: z.enum(["buy", "sell"]).default("buy"), coin: z.enum(["TXC", "ISK", "ZCU"]).default("TXC"), tokenIn: z.string().regex(/^(tsd|0x[0-9a-fA-F]{40})$/).optional(), preCoin: z.string().regex(/^[A-Z0-9.]{2,20}$/).optional() }).parse(i))
  .handler(async ({ data }) => {
    const { requireIpAllowance } = await import("@/lib/ip-rate.server");
    const { IP_LIMITS } = await import("@/lib/ip-rate");
    await requireIpAllowance("quote", IP_LIMITS.quote);
    const { quoteWrappedBuy } = await import("./chain.server");
    try {
      if (data.direction === "sell") {
        const { quoteWrappedSell } = await import("./sell.server");
        const q = await quoteWrappedSell(data.amount, data.coin);
        return { ok: true as const, error: null, ...q, wrapped: q.amountIn };
      }
      return { ok: true as const, error: null, ready: true, ...(await quoteWrappedBuy(data.amount, data.coin, data.tokenIn, data.preCoin)) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : "No price right now.", ready: false, amountIn: 0, usdc: 0, wrapped: 0, out: 0, venueName: "", bridgeFeeBps: 0, symbolIn: "", amountUsd: null };
    }
  });

export const startWrappedBuySwap = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ amount: z.string().regex(/^\d+(\.\d{1,8})?$/).max(30), direction: z.enum(["buy", "sell"]).default("buy"), shownOut: z.number().positive(), slippageBps: z.number().int(), coin: z.enum(["TXC", "ISK", "ZCU"]).default("TXC"), tokenIn: z.string().regex(/^(tsd|0x[0-9a-fA-F]{40})$/).optional(), preCoin: z.string().regex(/^[A-Z0-9.]{2,20}$/).optional() }).parse(i))
  .handler(async ({ data, context }) => {
    const { pilotTesterAccess } = await import("@/lib/admin-guard");
    const tester = await pilotTesterAccess(context as never);
    if (data.direction === "sell") {
      const { requestWrappedSell } = await import("./sell.server");
      return requestWrappedSell(context.userId, tester, data);
    }
    const { requestWrappedBuy } = await import("./chain.server");
    return requestWrappedBuy(context.userId, tester, data);
  });

export const getWrappedChainSwaps = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { listWrappedChains } = await import("./chain.server");
    return { swaps: await listWrappedChains(context.userId) };
  });

export const cancelMyWrappedChain = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ id: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    const { cancelWrappedChain } = await import("./chain.server");
    await cancelWrappedChain(context.userId, data.id);
    return { ok: true };
  });
