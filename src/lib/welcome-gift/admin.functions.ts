import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/admin-guard";
import { giftSettingsProblem, WELCOME_GIFT_REVIEWED } from "./rules";

export const getWelcomeGiftStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context as never);
    const { giftStatus } = await import("./gift.server");
    return giftStatus();
  });

export const saveWelcomeGiftSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ enabled: z.boolean(), dailyBudgetTxc: z.number().int().min(0).max(2_147_483_647) }).strict().parse(input))
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const { giftWalletConfigured } = await import("./kms.server");
    const why = giftSettingsProblem(data.enabled, data.dailyBudgetTxc, WELCOME_GIFT_REVIEWED, giftWalletConfigured());
    if (why) throw new Error(why);
    if (data.enabled) {
      const { dedicatedGiftWallet } = await import("./gift.server");
      await dedicatedGiftWallet();
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.rpc("save_txc_gift_settings", { _actor: context.userId, _enabled: data.enabled, _daily_budget: data.dailyBudgetTxc });
    if (error) throw new Error("Couldn't save the welcome-gift settings.");
    return { ok: true };
  });

export const resolveWelcomeGiftReview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid(), action: z.enum(["rebroadcast", "cancel"]), note: z.string().trim().min(3).max(500) }).strict().parse(input))
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const { resolveGiftReview } = await import("./gift.server");
    await resolveGiftReview(context.userId, data.id, data.action, data.note);
    return { ok: true };
  });
