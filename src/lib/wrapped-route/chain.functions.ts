import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Public quote for TSD -> TXC through wTXC (IP-capped like other quotes). */
export const quoteWrappedBuySwap = createServerFn({ method: "POST" })
  .inputValidator((i: unknown) => z.object({ amount: z.string().regex(/^\d+(\.\d{1,8})?$/).max(30), coin: z.enum(["TXC", "ISK", "ZCU"]).default("TXC"), tokenIn: z.string().regex(/^(tsd|0x[0-9a-fA-F]{40})$/).optional(), preCoin: z.string().regex(/^[A-Z0-9.]{2,20}$/).optional() }).parse(i))
  .handler(async ({ data }) => {
    const { requireIpAllowance } = await import("@/lib/ip-rate.server");
    const { IP_LIMITS } = await import("@/lib/ip-rate");
    await requireIpAllowance("quote", IP_LIMITS.quote);
    const { quoteWrappedBuy } = await import("./chain.server");
    try {
      return { ok: true as const, error: null, ...(await quoteWrappedBuy(data.amount, data.coin, data.tokenIn, data.preCoin)) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : "No price right now.", amountIn: 0, usdc: 0, wrapped: 0, out: 0, venueName: "", bridgeFeeBps: 0, symbolIn: "", amountUsd: null };
    }
  });

export const startWrappedBuySwap = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((i: unknown) => z.object({ amount: z.string().regex(/^\d+(\.\d{1,8})?$/).max(30), shownOut: z.number().positive(), slippageBps: z.number().int(), coin: z.enum(["TXC", "ISK", "ZCU"]).default("TXC"), tokenIn: z.string().regex(/^(tsd|0x[0-9a-fA-F]{40})$/).optional(), preCoin: z.string().regex(/^[A-Z0-9.]{2,20}$/).optional() }).parse(i))
  .handler(async ({ data, context }) => {
    const { pilotTesterAccess } = await import("@/lib/admin-guard");
    const tester = await pilotTesterAccess(context as never);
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
