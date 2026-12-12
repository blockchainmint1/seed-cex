import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

/** Every minute: check linked pockets for new deposits, longest-unchecked first. */
export const Route = createFileRoute("/api/public/jobs/deposits")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;
        const { syncDueDeposits } = await import("@/lib/activity/deposits.server");
        const result = await syncDueDeposits(12);
        return Response.json({ ok: true, ...result });
      },
    },
  },
});
