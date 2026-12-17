import { createFileRoute } from "@tanstack/react-router";
import { TradeTerminal } from "@/components/trade/TradeTerminal";

const title = "BTC / TSD Order Book — Seeds";
const description =
  "Bitcoin / Texas Stable Dollar order book on Seeds. Paused pending review and a funded native Bitcoin settlement test; Bitcoin delivery uses the Bitcoin network.";

export const Route = createFileRoute("/trade/btc-tsd")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: () => <TradeTerminal pairId="BTC_TSD" />,
});
