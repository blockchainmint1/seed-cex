import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const sendCloseCodeFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { sendCloseCode } = await import("./close.server");
    return sendCloseCode(context.userId);
  });

export const closeAccountFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ phrase: z.string().max(40), emailCode: z.string().max(12) }).parse(d))
  .handler(async ({ data, context }) => {
    const { closeAccount } = await import("./close.server");
    const { getRequestHeader } = await import("@tanstack/react-start/server");
    const bearer = (getRequestHeader("authorization") ?? "").replace(/^Bearer /, "") || null;
    return closeAccount(context.userId, data, context.claims as never, bearer);
  });
