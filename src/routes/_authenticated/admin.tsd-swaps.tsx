import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getStuckTsdRoutes } from "@/lib/admin-tsd-routes.functions";

export const Route = createFileRoute("/_authenticated/admin/tsd-swaps")({
  staticData: { sitemap: false },
  head: () => ({ meta: [{ title: "Stuck TSD swaps — Seeds admin" }, { name: "robots", content: "noindex" }] }),
  component: StuckTsdSwapsPage,
});

function where(r: { stage: string; tsdSent: boolean; usdcSent: boolean; direction: string }) {
  if (r.stage === "needs_ok") return "Waiting for the member's approval. Nothing from this swap has been sent.";
  if (r.direction === "buy" && r.tsdSent && r.usdcSent) return "TSD was sent and turned into USDC, and the USDC was sent into the swap network. Waiting for the coin to arrive.";
  if (r.direction === "buy" && r.tsdSent) return "TSD was sent to TSD Bridge. The USDC should be in the member's own pocket.";
  return "Started, but no coins recorded as sent yet.";
}

function StuckTsdSwapsPage() {
  const load = useServerFn(getStuckTsdRoutes);
  const q = useQuery({ queryKey: ["admin-stuck-tsd"], queryFn: () => load(), retry: false });
  return <section className="min-w-0 space-y-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="font-display text-2xl font-bold">Stuck TSD swaps</h2>
        <p className="mt-1 text-sm text-muted-foreground">TSD swaps that never finished. This list only shows them; it changes nothing.</p></div>
      <Button variant="outline" disabled={q.isFetching} onClick={() => void q.refetch()}><RefreshCw className="h-4 w-4" />Refresh</Button>
    </header>
    {q.error ? <p role="alert" className="text-sm text-destructive">{q.error.message}</p>
      : q.isPending ? <p className="text-sm text-muted-foreground">Loading…</p>
      : !q.data.length ? <p className="text-sm text-muted-foreground">No stuck TSD swaps.</p>
      : q.data.map((r) => <article key={r.id} className="border-b border-border pb-5">
        <div className="flex flex-wrap items-center gap-2"><AlertTriangle className="h-4 w-4 text-destructive" />
          <h3 className="font-semibold">{r.member}: {r.direction === "buy" ? `${r.amountIn} TSD → ${r.coin}` : `${r.amountIn} ${r.coin} → TSD`}</h3>
          {r.legacy ? <span className="text-xs text-destructive">Started before the approval fix</span> : null}
          <code className="ml-auto break-all text-xs text-muted-foreground">{r.id}</code></div>
        <p className="mt-2 text-sm">{where(r)}</p>
        {r.usdc != null ? <p className="mt-1 text-sm text-muted-foreground">USDC involved: {r.usdc}</p> : null}
        {r.error ? <p className="mt-1 text-sm text-muted-foreground">Last note: {r.error}</p> : null}
        <p className="mt-1 text-xs text-muted-foreground">Started {new Date(r.createdAt).toLocaleString()} · last change {new Date(r.updatedAt).toLocaleString()} · step "{r.stage}"</p>
      </article>)}
  </section>;
}
