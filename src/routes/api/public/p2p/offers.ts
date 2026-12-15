import { createFileRoute } from "@tanstack/react-router";

/**
 * Read-only partner feed of the ads already shown on /p2p (same builder, same filtering).
 * Only the fields allowed by publicOffer leave Seeds; nothing is written and no caller is identified.
 */
export const Route = createFileRoute("/api/public/p2p/offers")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => (await import("@/lib/api/v1.server")).apiPreflight(),
      GET: async ({ request }) => {
        const { publicJson, apiError, ERR } = await import("@/lib/api/v1.server");
        const { P2P_ASSET_IDS } = await import("@/lib/p2p-config");
        const url = new URL(request.url);
        const side = (url.searchParams.get("side") ?? "sell").toLowerCase();
        if (side !== "sell" && side !== "buy") return apiError(ERR.UNKNOWN, "side must be sell or buy", 400);
        const rawAsset = url.searchParams.get("asset");
        const asset = rawAsset ? P2P_ASSET_IDS.find((a) => a === rawAsset.toUpperCase()) : undefined;
        if (rawAsset && !asset) return apiError(ERR.UNKNOWN, "Unknown asset", 400);
        try {
          const { marketOffers } = await import("@/lib/p2p-offers.server");
          const { publicOffer } = await import("@/lib/p2p-public");
          const list = await marketOffers({ side, asset });
          return publicJson({ offers: list.map(publicOffer).filter((o) => o !== null) }, 60);
        } catch (e) {
          console.error("public p2p offers failed", e);
          return apiError(ERR.UNKNOWN, "The seller list is unavailable right now", 503);
        }
      },
    },
  },
});
