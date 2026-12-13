import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

/** Public, IP-capped CCTP fee preview. There is intentionally no start/send function yet. */
export const quoteCirclePreview = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({
    originNetwork: z.enum(["ethereum", "base"]), destinationNetwork: z.enum(["ethereum", "base"]),
    tokenIn: z.string().regex(/^0x[0-9a-f]{40}$/i), tokenOut: z.string().regex(/^0x[0-9a-f]{40}$/i),
    amount: z.string().regex(/^\d{1,12}(\.\d{1,6})?$/),
  }).parse(input))
  .handler(async ({ data }) => {
    const { requireIpAllowance } = await import("@/lib/ip-rate.server");
    const { IP_LIMITS } = await import("@/lib/ip-rate");
    await requireIpAllowance("quote", IP_LIMITS.quote);
    const { previewCircle } = await import("./quote.server");
    return previewCircle(data, data.amount);
  });
