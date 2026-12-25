import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-guard";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Admins: how many members have a stored PIN now, and each reset so far with who its notice would reach. */
export const getPinResetStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context as never);
    const { pinResetStatus } = await import("./team-reset.server");
    return pinResetStatus();
  });

/** Admins: wipe every stored Seeds PIN. Needs the typed confirmation words and a reason; every wipe is logged. */
export const resetAllSeedsPins = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ confirm: z.string().max(40), reason: z.string().max(400) }).parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const { resetAllPins } = await import("./team-reset.server");
    return resetAllPins(context.userId, data);
  });
