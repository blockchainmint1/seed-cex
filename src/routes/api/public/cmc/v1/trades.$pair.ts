import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/cmc/v1/trades/$pair")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => (await import("@/lib/cmc-api.server")).corsPreflight(),
      GET: async ({ request, params }) => (await import("@/lib/cmc-api.server")).cmcTradesResponse(request, params.pair),
    },
  },
});
