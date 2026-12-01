import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { stepUpProofSchema, stepUpIntentSchema } from "@/lib/step-up/step-up.functions";

export const getMyApprovalPin = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { myPinStatus } = await import("./pin.server");
    return myPinStatus(context.userId);
  });

export const saveMyApprovalPin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    pin: z.string().regex(/^\d{6}$/), revision: z.number().int().min(0).max(2_000_000_000), intent: stepUpIntentSchema, proof: stepUpProofSchema,
  }).parse(d))
  .handler(async ({ context, data }) => {
    const { savePin } = await import("./pin.server");
    return savePin({ userId: context.userId, claims: context.claims, pin: data.pin, revision: data.revision,
      intent: data.intent ?? null, proof: data.proof, pepper: process.env["SEEDS_APPROVAL_PIN_SECRET"] ?? "" });
  });