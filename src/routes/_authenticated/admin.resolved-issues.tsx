import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { CheckCircle2, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { resolvedIssueOutcome } from "@/components/admin/resolved-issues";
import { getTradeLessons } from "@/lib/admin-issues.functions";

export const Route = createFileRoute("/_authenticated/admin/resolved-issues")({
  staticData: { sitemap: false },
  head: () => ({ meta: [
    { title: "Resolved trade issues — Seeds admin" },
    { name: "description", content: "Completed and called-off Seeds trade issues from the last 90 days." },
    { property: "og:title", content: "Resolved trade issues — Seeds admin" },
    { property: "og:description", content: "Review outcomes, causes and lessons for resolved Seeds trade issues." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
    { name: "robots", content: "noindex" },
  ] }),
  component: ResolvedIssuesPage,
});

function ResolvedIssuesPage() {
  const load = useServerFn(getTradeLessons);
  const q = useQuery({ queryKey: ["admin-lessons"], queryFn: () => load(), retry: false, refetchInterval: 60_000 });
  const [search, setSearch] = useState("");
  const [outcome, setOutcome] = useState("all");
  const resolved = (q.data?.causes ?? []).flatMap((cause) => cause.trades.flatMap((trade) => {
    const result = resolvedIssueOutcome(trade.status);
    return result ? [{ ...trade, outcome: result, causeLabel: cause.label }] : [];
  })).sort((a, b) => b.at.localeCompare(a.at));
  const rows = resolved.filter((r) => (outcome === "all" || r.outcome === outcome) &&
    `${r.id} ${r.pair} ${r.causeLabel} ${r.lesson ?? ""}`.toLowerCase().includes(search.toLowerCase()));
  return <section className="min-w-0 space-y-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="font-display text-2xl font-bold">Resolved issues</h2>
        <p className="mt-1 text-sm text-muted-foreground">{q.data ? `${resolved.length} resolved trade issues in the last 90 days` : "Checking resolved issues…"}</p></div>
      <Button variant="outline" disabled={q.isFetching} onClick={() => void q.refetch()}><RefreshCw className="h-4 w-4" />Refresh</Button>
    </header>
    <div className="flex flex-wrap items-center gap-3 border-b border-border pb-3">
      <label className="flex min-w-0 flex-1 items-center gap-2"><Search className="h-4 w-4 shrink-0 text-muted-foreground" /><input aria-label="Search resolved issues" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Trade ID, market or cause" className="min-w-0 flex-1 bg-transparent text-sm outline-none" /></label>
      <select aria-label="Resolution outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)} className="rounded-md border border-input bg-background px-2 py-2 text-sm text-foreground"><option value="all">All outcomes</option><option value="Completed">Completed</option><option value="Called off">Called off</option><option value="Refunded">Refunded</option><option value="Closed by the team">Closed by the team</option></select>
    </div>
    {q.error ? <p role="alert" className="text-sm text-destructive">{q.error.message}</p> : q.isPending ? <p className="text-sm text-muted-foreground">Loading resolved issues…</p> : !rows.length ? <p className="text-sm text-muted-foreground">{search || outcome !== "all" ? "No matching resolved issues." : "No resolved issues in the last 90 days."}</p> : rows.map((r) => <article key={r.id} className="border-b border-border pb-5">
      <div className="flex flex-wrap items-center gap-2"><CheckCircle2 className="h-4 w-4 text-primary" /><h3 className="font-semibold">{r.pair.replaceAll("_", " / ")}</h3><span className="text-xs text-primary">{r.outcome}</span><code className="ml-auto break-all text-xs text-muted-foreground">{r.id}</code></div>
      <p className="mt-2 text-sm">{r.causeLabel}<span className="text-xs text-muted-foreground"> · {r.confirmed ? "Confirmed by team" : "Detected cause"}</span></p>
      <p className="mt-1 text-xs text-muted-foreground">Matched {r.at ? new Date(r.at).toLocaleString() : "—"}</p>
      {r.lesson ? <p className="mt-2 whitespace-pre-wrap text-sm"><span className="font-semibold">Lesson: </span>{r.lesson}</p> : null}
    </article>)}
  </section>;
}