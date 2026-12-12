import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/api/brain-analyze")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { brainAnalysisResponse } = await import("@/lib/brain-stream.server");
        return brainAnalysisResponse(request);
      },
    },
  },
});
