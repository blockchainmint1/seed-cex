import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

/** Prepared callback only; schedule activation waits for funding and independent review. */
export const Route = createFileRoute("/api/public/jobs/txc-gifts")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const failure = await authenticateCronRequest(request);
        if (failure) return failure;
        const { advanceWelcomeGifts } = await import("@/lib/welcome-gift/gift.server");
        const result = await advanceWelcomeGifts();
        return Response.json({ ok: true, ...result });
      },
    },
  },
});