import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/v1/ticker/price")({
  staticData: { sitemap: false },
  server: {
    handlers: {
      OPTIONS: async () => (await import("@/lib/api/v1.server")).apiPreflight(),
      GET: async ({ request }) => {
        const { resolveSymbol, buildPrices, marketData, apiError, ERR, symbolOf } = await import(
          "@/lib/api/v1.server"
        );
        const { fetchStats } = await import("@/lib/market.server");
        const url = new URL(request.url);
        const raw = url.searchParams.get("symbol");
        if (!raw) return marketData(() => buildPrices(), 5);
        const pair = resolveSymbol(raw);
        if (!pair) return apiError(ERR.BAD_SYMBOL, "Invalid symbol", 400);
        return marketData(async () => ({ symbol: symbolOf(pair), price: ((await fetchStats(pair.id)).last ?? 0).toFixed(8) }), 5);
      },
    },
  },
});
