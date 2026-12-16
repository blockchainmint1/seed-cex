import { createFileRoute } from "@tanstack/react-router";

/** First partner address for the seller list; same answer as /api/public/v1/p2p/offers. Kept so existing apps keep working. */
export const Route = createFileRoute("/api/public/p2p/offers")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => (await import("@/lib/api/v1.server")).apiPreflight(),
      GET: async ({ request }) => (await import("@/lib/p2p-public.server")).p2pOffersResponse(request),
    },
  },
});
