import { createFileRoute, Link } from "@tanstack/react-router";
import { EmbeddedDeck } from "@/components/deck/embedded-player";
import { p2pSlides } from "@/components/deck/p2p-slides";
import { P2P_FILES } from "@/lib/p2p-guide";

const title = "Seeds P2P Deck — The Marketplace in 12 Slides";
const description = "A short presentation of the Seeds P2P marketplace: how a trade works, what protects it, and how any app can connect.";

export const Route = createFileRoute("/p2p/deck")({
  staticData: { sitemap: false },
  // ?print=1 lays every slide out one after another; scripts/p2p-export.py turns that into the PDF.
  validateSearch: (search: Record<string, unknown>): { print?: boolean } =>
    search["print"] === 1 || search["print"] === "1" || search["print"] === true ? { print: true } : {},
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: "Seeds P2P deck" },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [{ rel: "canonical", href: "https://seeds.honest.money/p2p/overview" }],
  }),
  component: Deck,
});

function Deck() {
  const { print } = Route.useSearch();
  if (print) {
    return (
      <div id="p2p-deck-print" className="deck-theme">
        {p2pSlides.map((s, i) => (
          <div key={s.title} className="p2p-print-slide h-[1080px] w-[1920px] overflow-hidden">{s.render(i + 1)}</div>
        ))}
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-7xl px-5 py-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">Seeds P2P deck</h1>
        <Link to="/p2p/overview" className="text-sm font-semibold text-primary">Read the full overview</Link>
      </div>
      <EmbeddedDeck slides={p2pSlides} label="Seeds P2P deck" pdfUrl={P2P_FILES.deckPdf} pdfName="Seeds-P2P-Deck.pdf" />
    </div>
  );
}
