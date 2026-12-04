import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

/** Hourly: daily read-only balance snapshot of each linked wallet, at the hour of day it was linked. */
export const Route = createFileRoute("/api/public/jobs/balance-snapshot")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;
        const { takeDueBalanceSnapshots } = await import("@/lib/balance-snapshot/snapshot.server");
        const result = await takeDueBalanceSnapshots();
        return Response.json({ ok: true, ...result });
      },
    },
  },
});
