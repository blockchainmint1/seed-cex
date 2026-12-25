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
    pin: z.string().regex(/^\d{6}$/), currentPin: z.string().regex(/^\d{6}$/).nullable().default(null), forgot: z.boolean().default(false), revision: z.number().int().min(0).max(2_000_000_000), intent: stepUpIntentSchema, proof: stepUpProofSchema,
  }).parse(d))
  .handler(async ({ context, data }) => {
    const { savePin } = await import("./pin.server");
    return savePin({ userId: context.userId, claims: context.claims, pin: data.pin, revision: data.revision,
      intent: data.intent ?? null, proof: data.proof, pepper: process.env["SEEDS_APPROVAL_PIN_SECRET"] ?? "",
      currentPin: data.currentPin, forgot: data.forgot });
  });

export const cancelMyPinReset = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { cancelMyHold } = await import("./pin.server");
    return cancelMyHold(context.userId);
  });

/** From the email/Telegram link; works without signing in (the owner may be locked out). */
export const cancelPinResetByLink = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ token: z.string().regex(/^[0-9a-f]{64}$/) }).parse(d))
  .handler(async ({ data }) => {
    const { cancelHoldByToken } = await import("./pin.server");
    return { cancelled: await cancelHoldByToken(data.token) };
  });

export const getMyApprovalSetup = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { approvalSetup } = await import("./method.server");
    const s = await approvalSetup(context.userId);
    return { chosen: s.chosen, method: s.method, tester: s.tester, pinOpen: s.pinOpen, pinSet: s.pinSet, lockedUntil: s.lockedUntil, telegramReady: s.telegramReady };
  });

/** Changing how trades are approved needs "confirm it's you" (email code or 2FA) — the same check as setting a PIN. */
export const saveMyApprovalMethod = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    method: z.enum(["telegram", "pin", "both"]), currentPin: z.string().regex(/^\d{6}$/).nullable().default(null), intent: stepUpIntentSchema, proof: stepUpProofSchema,
  }).parse(d))
  .handler(async ({ context, data }) => {
    const { stepUpSince, requireStepUp } = await import("@/lib/step-up/step-up.server");
    const since = await stepUpSince(context.userId, "approval_pin", { kind: "intent", token: data.intent ?? null });
    if (since == null) throw new Error("Open this screen again before saving.");
    await requireStepUp(context.userId, context.claims, "approval_pin", data.proof, since);
    const { saveMethod } = await import("./method.server");
    const s = await saveMethod(context.userId, data.method, data.currentPin, process.env["SEEDS_APPROVAL_PIN_SECRET"] ?? "");
    return { chosen: s.chosen, method: s.method, tester: s.tester, pinOpen: s.pinOpen, pinSet: s.pinSet, lockedUntil: s.lockedUntil, telegramReady: s.telegramReady };
  });

export const getMyPinRequests = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { myPinRequests } = await import("@/lib/pocket-send/approvals.server");
    return myPinRequests(context.userId);
  });

export const decideMyPinRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    approvalId: z.string().uuid(), choice: z.enum(["yes", "no"]), pin: z.string().max(6),
  }).parse(d))
  .handler(async ({ context, data }) => {
    const { decideWithPin } = await import("@/lib/pocket-send/approvals.server");
    return decideWithPin({ userId: context.userId, approvalId: data.approvalId, choice: data.choice, pin: data.pin,
      pepper: process.env["SEEDS_APPROVAL_PIN_SECRET"] ?? "" });
  });
