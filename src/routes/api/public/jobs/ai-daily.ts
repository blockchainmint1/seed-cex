import { createFileRoute } from "@tanstack/react-router";

// Seeds AI daily job (request step, or the step named in the body). Steps and schedule: src/lib/ai/daily-job.server.ts.
export const Route = createFileRoute("/api/public/jobs/ai-daily")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => (await import("@/lib/ai/daily-job.server")).runAiDailyJob(request),
    },
  },
});
