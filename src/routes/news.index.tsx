import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight, CalendarDays } from "lucide-react";
import { NEWS_POSTS } from "@/lib/news";

const description = "Seeds news and announcements: the December 31 trading competition, CoinMarketCap integration and the VolTrade 50K competition launching January 4.";

export const Route = createFileRoute("/news/")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: "Seeds News — Competitions, Market Data and Product Updates" },
      { name: "description", content: description },
      { property: "og:title", content: "Seeds News and Announcements" },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: NewsIndex,
});

function NewsIndex() {
  return (
    <div className="mx-auto max-w-7xl px-5 py-12 sm:py-16">
      <header className="max-w-3xl">
        <p className="font-mono text-[11px] font-semibold tracking-[0.28em] text-primary uppercase">Seeds newsroom</p>
        <h1 className="mt-4 font-display text-5xl font-bold leading-[1.02] tracking-[-0.04em] text-foreground sm:text-7xl">
          What’s happening<br />at Seeds.
        </h1>
        <p className="mt-6 max-w-2xl text-lg leading-relaxed text-muted-foreground">
          Product updates, market-data connections and upcoming competitions — with the dates we know and the details still to come.
        </p>
      </header>

      <section aria-labelledby="latest-news" className="mt-14">
        <div className="flex items-end justify-between gap-4 border-b border-border pb-4">
          <h2 id="latest-news" className="font-display text-xl font-semibold text-foreground">Latest announcements</h2>
          <p className="font-mono text-[11px] tracking-[0.16em] text-muted-foreground uppercase">December 2026</p>
        </div>

        <div className="mt-6 grid gap-5 lg:grid-cols-3">
          {NEWS_POSTS.map((post, index) => (
            <article key={post.slug} className="group relative flex min-h-[25rem] flex-col border-t-2 border-border bg-card/40 p-6 transition-colors hover:border-primary hover:bg-card sm:p-7">
              <div className="flex items-center justify-between gap-3">
                <span className="font-mono text-xs text-muted-foreground">0{index + 1}</span>
                <span className="rounded-full border border-border px-2.5 py-1 font-mono text-[10px] tracking-[0.12em] text-muted-foreground uppercase">{post.status}</span>
              </div>
              <div className="mt-8 flex items-center gap-2 text-xs text-primary">
                <CalendarDays aria-hidden className="size-4 shrink-0" />
                {post.dateTime ? <time dateTime={post.dateTime}>{post.dateLabel}</time> : <span>{post.dateLabel}</span>}
              </div>
              <h3 className="mt-4 font-display text-2xl font-semibold leading-tight tracking-tight text-foreground">
                <Link to={post.path} className="transition-colors group-hover:text-primary">
                  {post.title}
                  <span className="absolute inset-0" aria-hidden="true" />
                </Link>
              </h3>
              <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{post.summary}</p>
              <div className="mt-auto flex items-center justify-between gap-3 pt-8">
                <span className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">{post.category}</span>
                <span className="flex items-center gap-1.5 text-sm font-semibold text-primary">Read<ArrowUpRight aria-hidden className="size-4 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" /></span>
              </div>
            </article>
          ))}
        </div>
      </section>

      <p className="mt-10 max-w-3xl text-xs leading-relaxed text-muted-foreground">
        Dates marked scheduled are plans, not guarantees. Final competition rules and integration details will be added to each announcement when confirmed.
      </p>
    </div>
  );
}
