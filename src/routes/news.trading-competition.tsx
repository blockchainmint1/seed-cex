import { createFileRoute } from "@tanstack/react-router";
import { NewsArticle } from "@/components/site/NewsArticle";
import { tradingCompetitionNews } from "@/lib/news";

const post = tradingCompetitionNews;

export const Route = createFileRoute("/news/trading-competition")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: "Seeds Trading Competition Goes Live December 31 | Seeds News" },
      { name: "description", content: post.summary },
      { property: "og:title", content: post.title },
      { property: "og:description", content: post.summary },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TradingCompetitionNews,
});

function TradingCompetitionNews() {
  return <NewsArticle post={post} />;
}
