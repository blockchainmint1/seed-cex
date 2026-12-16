import { createFileRoute } from "@tanstack/react-router";
import { NewsArticle } from "@/components/site/NewsArticle";
import { coinMarketCapNews } from "@/lib/news";

const post = coinMarketCapNews;

export const Route = createFileRoute("/news/coinmarketcap-integration")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: "CoinMarketCap Integration Coming Soon | Seeds News" },
      { name: "description", content: post.summary },
      { property: "og:title", content: post.title },
      { property: "og:description", content: post.summary },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: CoinMarketCapNews,
});

function CoinMarketCapNews() {
  return <NewsArticle post={post} />;
}
