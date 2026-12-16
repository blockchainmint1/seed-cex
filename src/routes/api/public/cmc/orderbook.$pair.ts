import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/cmc/orderbook/$pair")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => (await import("@/lib/cmc-api.server")).corsPreflight(),
      GET: async ({ request, params }) => (await import("@/lib/cmc-api.server")).cmcOrderBookResponse(request, params.pair),
    },
  },
});
