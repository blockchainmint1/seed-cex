import { createFileRoute } from "@tanstack/react-router";
import { NewsArticle } from "@/components/site/NewsArticle";
import { volTradeNews } from "@/lib/news";

const post = volTradeNews;

export const Route = createFileRoute("/news/voltrade-50k-competition")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: "VolTrade 50K Competition Launches January 4 | Seeds News" },
      { name: "description", content: post.summary },
      { property: "og:title", content: post.title },
      { property: "og:description", content: post.summary },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: VolTradeNews,
});

function VolTradeNews() {
  return <NewsArticle post={post} />;
}
