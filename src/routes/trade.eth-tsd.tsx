import { createFileRoute } from "@tanstack/react-router";
import { TradeTerminal } from "@/components/trade/TradeTerminal";

const title = "ETH / TSD Order Book — Seeds";
const description =
  "Ethereum / Texas Stable Dollar order book on Seeds. This book is paused after retirement of the TEXITcoin Ether token. Native Ethereum swaps and withdrawals remain separate.";

export const Route = createFileRoute("/trade/eth-tsd")({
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
  component: () => <TradeTerminal pairId="ETH_TSD" />,
});
