import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isTesterUser } from "@/lib/ai/execute.server";

const pair = z.object({
  originNetwork: z.enum(["ethereum", "base"]), destinationNetwork: z.enum(["ethereum", "base"]),
  tokenIn: z.string().regex(/^0x[0-9a-f]{40}$/i), tokenOut: z.string().regex(/^0x[0-9a-f]{40}$/i),
});

/** Admission is re-checked server-side (bridgeAdmissionProblem); the Swap card only offers it when circleStartStatus says so. */
export const requestMyEvmBridge = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ provider: z.enum(["circle", "lifi"]), pair, amount: z.string().regex(/^\d{1,12}(\.\d{1,6})?$/), shownOut: z.number().positive() }).parse(input))
  .handler(async ({ data, context }) => {
    const { requestEvmBridge } = await import("./execution.server");
    return requestEvmBridge(context.userId, await isTesterUser(context.userId), data.provider, data.pair, data.amount, data.shownOut);
  });

export const getMyEvmBridges = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { listEvmBridges } = await import("./execution.server");
    return listEvmBridges(context.userId);
  });

export const cancelMyEvmBridge = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { cancelEvmBridge } = await import("./execution.server");
    await cancelEvmBridge(data.id, context.userId);
    return { ok: true };
  });

export const getCircleStartStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { bridgeAdmissionProblem } = await import("./rules");
    const tester = await isTesterUser(context.userId);
    const problem = bridgeAdmissionProblem("circle", tester);
    return { canStart: problem === null, reason: problem, lifiCanStart: bridgeAdmissionProblem("lifi", tester) === null };
  });
