import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-guard";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Everyone: which paths are off, early access only, or open. States only. */
export const getPathStates = createServerFn({ method: "GET" }).handler(async () => {
  const { publicPathStates } = await import("./paths.server");
  return publicPathStates();
});

/** Admins: every path with its notes and the change history. */
export const getAdminPaths = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context as never);
    const { adminPaths } = await import("./paths.server");
    return adminPaths();
  });

/** Admins: switch a path, save notes, and optionally stamp it as tested. Logged. */
export const saveAdminPath = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ key: z.string().max(40), state: z.enum(["off", "testers", "open"]), notes: z.string().max(4000), tested: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const { savePath } = await import("./paths.server");
    return savePath(context.userId, data);
  });
