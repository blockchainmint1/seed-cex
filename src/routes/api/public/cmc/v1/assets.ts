import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/cmc/v1/assets")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => (await import("@/lib/cmc-api.server")).corsPreflight(),
      GET: async () => (await import("@/lib/cmc-api.server")).cmcAssetsResponse(),
    },
  },
});
