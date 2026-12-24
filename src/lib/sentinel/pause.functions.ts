import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "@/lib/admin-guard";
import { liftNoteProblem, type OpenPause } from "./pause";

export type SentinelPauseStatus = { known: boolean; open: OpenPause[] };

/** Whether HME Sentinel has trading paused, and for which cutoff. Admins only. */
export const getSentinelPause = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SentinelPauseStatus> => {
    await requireAdmin(context as never);
    const { readOpenPauses } = await import("./pause.server");
    const r = await readOpenPauses();
    return r.ok ? { known: true, open: r.open } : { known: false, open: [] };
  });

/** Reopen trading after a Sentinel cutoff. Admins only, with a written reason; it changes nothing in AWS. */
export const liftSentinelPause = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ note: z.string().max(500) }).parse(input))
  .handler(async ({ data, context }) => {
    await requireAdmin(context as never);
    const problem = liftNoteProblem(data.note);
    if (problem) throw new Error(problem);
    const { liftSentinelPauses } = await import("./pause.server");
    const lifted = await liftSentinelPauses(context.userId, data.note.trim());
    const { alertAdmins } = await import("@/lib/alerts.server");
    await alertAdmins(`✅ <b>Trading reopened after an HME Sentinel pause</b>\n${lifted} pause(s) lifted by an admin.`).catch((e) => console.error("[sentinel] lift alert failed", e));
    return { lifted };
  });
