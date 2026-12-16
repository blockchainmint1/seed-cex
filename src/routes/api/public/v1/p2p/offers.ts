import { createFileRoute } from "@tanstack/react-router";

/** The ads shown on /p2p, for any outside app (read-only; rules in p2p-public.ts). */
export const Route = createFileRoute("/api/public/v1/p2p/offers")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => (await import("@/lib/api/v1.server")).apiPreflight(),
      GET: async ({ request }) => (await import("@/lib/p2p-public.server")).p2pOffersResponse(request),
    },
  },
});
