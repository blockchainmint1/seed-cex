import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, CalendarDays, ChevronRight } from "lucide-react";
import type { NewsPost } from "@/lib/news";
import { NEWS_POSTS } from "@/lib/news";
import { Button } from "@/components/ui/button";

export function NewsArticle({ post }: { post: NewsPost }) {
  const others = NEWS_POSTS.filter((item) => item.slug !== post.slug);

  return (
    <div className="mx-auto max-w-7xl px-5 py-10 sm:py-14">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Link to="/news" className="transition-colors hover:text-primary">News</Link>
        <ChevronRight aria-hidden className="size-3.5" />
        <span className="text-foreground">{post.category}</span>
      </nav>

      <article className="mt-10">
        <header className="max-w-4xl border-b border-border pb-10">
          <div className="flex flex-wrap items-center gap-3">
            <span className="rounded-full border border-primary/40 bg-primary/10 px-3 py-1 font-mono text-[11px] font-semibold tracking-[0.16em] text-primary uppercase">
              {post.status}
            </span>
            <span className="font-mono text-[11px] tracking-[0.16em] text-muted-foreground uppercase">
              {post.category}
            </span>
          </div>
          <h1 className="mt-6 font-display text-4xl font-bold leading-[1.08] tracking-[-0.03em] text-foreground sm:text-6xl">
            {post.title}
          </h1>
          <p className="mt-6 max-w-3xl text-lg leading-relaxed text-muted-foreground">{post.summary}</p>
          <p className="mt-6 font-mono text-xs text-muted-foreground">Published {post.published}</p>
        </header>

        <div className="mt-10 grid gap-12 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-16">
          <div className="max-w-3xl space-y-10">
            {post.sections.map((section, index) => (
              <section key={section.title} aria-labelledby={`news-section-${index}`}>
                <p className="font-mono text-[11px] tracking-[0.2em] text-primary uppercase">0{index + 1}</p>
                <h2 id={`news-section-${index}`} className="mt-2 font-display text-2xl font-semibold tracking-tight text-foreground">
                  {section.title}
                </h2>
                {section.paragraphs?.map((paragraph) => (
                  <p key={paragraph} className="mt-4 text-base leading-relaxed text-muted-foreground">{paragraph}</p>
                ))}
                {section.bullets ? (
                  <ul className="mt-5 space-y-3">
                    {section.bullets.map((bullet) => (
                      <li key={bullet} className="flex gap-3 text-base leading-relaxed text-muted-foreground">
                        <span aria-hidden className="mt-[0.7em] size-1.5 shrink-0 rounded-full bg-primary" />
                        <span>{bullet}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </section>
            ))}
          </div>

          <aside className="space-y-8 lg:pt-1">
            <div className="border-t-2 border-primary pt-5">
              <p className="font-mono text-[11px] tracking-[0.2em] text-primary uppercase">At a glance</p>
              <div className="mt-5 flex gap-3">
                <CalendarDays aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
                <div>
                  <p className="text-sm font-semibold text-foreground">{post.status}</p>
                  {post.dateTime ? (
                    <time dateTime={post.dateTime} className="mt-1 block text-sm text-muted-foreground">{post.dateLabel}</time>
                  ) : (
                    <p className="mt-1 text-sm text-muted-foreground">{post.dateLabel}</p>
                  )}
                </div>
              </div>
              {post.cta ? (
                <Button asChild className="mt-6 w-full">
                  <Link to={post.cta.to}>{post.cta.label}<ArrowRight aria-hidden className="size-4" /></Link>
                </Button>
              ) : null}
            </div>

            <div className="border-t border-border pt-5">
              <p className="font-mono text-[11px] tracking-[0.2em] text-muted-foreground uppercase">More Seeds news</p>
              <div className="mt-4 space-y-4">
                {others.map((item) => (
                  <Link key={item.slug} to={item.path} className="group block text-sm font-semibold leading-snug text-foreground transition-colors hover:text-primary">
                    {item.title}
                    <ArrowRight aria-hidden className="ml-1 inline size-3.5 transition-transform group-hover:translate-x-0.5" />
                  </Link>
                ))}
              </div>
            </div>
          </aside>
        </div>

        <footer className="mt-14 border-t border-border pt-6">
          <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
            Announcements describe plans, not financial advice. Crypto trading involves risk. Read the{" "}
            <Link to="/risk" className="text-primary underline-offset-4 hover:underline">Seeds risk disclosure</Link>.
          </p>
          <Button asChild variant="outline" className="mt-6">
            <Link to="/news"><ArrowLeft aria-hidden className="size-4" />All Seeds news</Link>
          </Button>
        </footer>
      </article>
    </div>
  );
}
