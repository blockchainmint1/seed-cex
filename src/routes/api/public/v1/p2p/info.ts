import { createFileRoute } from "@tanstack/react-router";

/** Coins, payment methods, limits and the buy-link format for outside apps (no member data). */
export const Route = createFileRoute("/api/public/v1/p2p/info")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => (await import("@/lib/api/v1.server")).apiPreflight(),
      GET: async ({ request }) => (await import("@/lib/p2p-public.server")).p2pInfoResponse(request),
    },
  },
});
