import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getTradeLessons } from "@/lib/admin-issues.functions";

export const Route = createFileRoute("/_authenticated/admin/lessons")({
  staticData: { sitemap: false },
  head: () => ({ meta: [
    { title: "Lessons from held trades — Seeds admin" }, { name: "description", content: "Every trade that went wrong, grouped by cause." },
    { property: "og:title", content: "Lessons — Seeds admin" }, { property: "og:description", content: "Held trades grouped by cause." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }, { name: "robots", content: "noindex" },
  ] }), component: LessonsPage,
});

function LessonsPage() {
  const load = useServerFn(getTradeLessons);
  const q = useQuery({ queryKey: ["admin-lessons"], queryFn: () => load(), retry: false });
  return <section className="min-w-0 space-y-6">
    <header><h2 className="font-display text-2xl font-bold">Lessons from trades that went wrong</h2>
      <p className="mt-1 text-sm text-muted-foreground">{q.data ? `${q.data.total} trades in the last 90 days, grouped by what went wrong. A cause that repeats is a bug to fix in the app.` : "Loading…"}</p></header>
    {q.error ? <p role="alert" className="text-sm text-destructive">{q.error.message}</p> : null}
    {q.data && !q.data.causes.length ? <p className="text-sm text-muted-foreground">No trades went wrong in the last 90 days.</p> : null}
    {q.data?.causes.map((c) => <article key={c.id} className="border-b border-border pb-5">
      <div className="flex flex-wrap items-baseline gap-3"><h3 className="font-semibold">{c.label}</h3><span className="text-sm tabular-nums">{c.count} trade{c.count === 1 ? "" : "s"}</span>{c.open ? <span className="text-xs text-destructive">{c.open} still held</span> : null}{c.count > 1 ? <span className="text-xs font-semibold text-destructive">Repeating: fix in the app</span> : null}</div>
      <p className="mt-1 text-sm text-muted-foreground">{c.explain}</p>
      <p className="mt-1 text-sm"><span className="font-semibold">Fix: </span>{c.appFix}</p>
      <details className="mt-2"><summary className="cursor-pointer text-sm">Trades</summary><ul className="mt-2 space-y-2">{c.trades.map((t) => <li key={t.id} className="text-sm"><span className="font-medium">{t.pair.replaceAll("_", " / ")}</span> · {t.at ? new Date(t.at).toLocaleDateString() : ""} · {t.status === "disputed" ? <Link to="/admin/issues" className="text-primary underline">held</Link> : t.status}{t.confirmed ? "" : " · cause detected"}<p className="text-xs text-muted-foreground">{t.summary}</p>{t.lesson ? <p className="text-xs">Lesson: {t.lesson}</p> : null}</li>)}</ul></details>
    </article>)}
  </section>;
}
