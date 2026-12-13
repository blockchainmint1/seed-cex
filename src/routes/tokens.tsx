import { createFileRoute } from "@tanstack/react-router";
import { TokenBuilder } from "@/components/tokens/TokenBuilder";

export const Route = createFileRoute("/tokens")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: "Token Studio — launch an Omni token on TEXITcoin | Seeds" },
      { name: "description", content: "Design and launch a real fixed or managed Omni token from your own TXC pocket, with exact-term owner approval and on-chain progress." },
      { property: "og:title", content: "Seeds Token Studio — Omni on TEXITcoin" },
      { property: "og:description", content: "From first detail to first block. Create a fixed or managed Omni token from your own TXC pocket." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TokenBuilder,
});
