import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { PackageCheck } from "lucide-react";
import { adminListBundleSellers, adminReviewBundleSeller, type AdminBundleSellerRow } from "@/lib/p2p-bundle-sellers.functions";
import { BUNDLES, BUNDLE_SELLER_STATUS_LABEL, bundleSellerReviewProblem, type BundleSellerReview } from "@/lib/billing/bundles";
import { Card, Note, TabTitle, inputCls } from "@/components/account/ui";
import { Loading } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { fmtAgo } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/admin/bundles")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Bundle sellers — Seeds admin" },
      { name: "description", content: "Approve and review P2P sellers who may supply starter bundles." },
      { property: "og:title", content: "Bundle sellers — Seeds admin" },
      { property: "og:description", content: "Review P2P starter-bundle seller applications and decision history." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminBundles,
});

function AdminBundles() {
  const load = useServerFn(adminListBundleSellers);
  const q = useQuery({ queryKey: ["admin-bundle-sellers"], queryFn: () => load(), retry: false });
  const rows = q.data?.rows ?? [];
  const counts = rows.reduce<Record<string, number>>((out, r) => ({ ...out, [r.status]: (out[r.status] ?? 0) + 1 }), {});
  return (
    <div className="space-y-6">
      <TabTitle title="Starter-bundle sellers" desc="Approve which P2P sellers may receive bundle orders. Approval is not funding proof: the order path must still price and reserve every coin on its named network before a buyer pays." />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(["requested", "approved", "paused", "declined"] as const).map((s) => (
          <div key={s} className="rounded-md border border-border p-4"><p className="font-mono text-[10px] tracking-[0.15em] text-muted-foreground uppercase">{BUNDLE_SELLER_STATUS_LABEL[s]}</p><p className="mt-1 font-display text-2xl font-bold">{counts[s] ?? 0}</p></div>
        ))}
      </div>
      <Note>Bundle buying remains off. Active listings below are a coverage checklist, not proof that the seller can fund a whole bundle.</Note>
      {q.isPending ? <Loading /> : q.error ? <Note tone="error">{q.error instanceof Error ? q.error.message : "Couldn't load applications."}</Note> : rows.length ? (
        <div className="space-y-4">{rows.map((r) => <SellerCard key={r.userId} row={r} />)}</div>
      ) : (
        <Card><p className="text-sm text-muted-foreground">No seller applications yet. Sellers apply from Account → P2P → My listings.</p></Card>
      )}
      {q.data?.events.length ? (
        <Card title="Decision history" desc="Newest first. Requests and reviews are append-only.">
          <ul className="divide-y divide-border text-sm">
            {q.data.events.map((e) => (
              <li key={e.id} className="py-3 first:pt-0 last:pb-0">
                <span className="font-semibold text-foreground">{e.seller}</span> · {BUNDLE_SELLER_STATUS_LABEL[e.action]} · <span className="text-muted-foreground">by {e.actor} · {fmtAgo(e.at)}</span>
                {e.note ? <p className="mt-1 text-muted-foreground">{e.note}</p> : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

function SellerCard({ row }: { row: AdminBundleSellerRow }) {
  const qc = useQueryClient();
  const review = useServerFn(adminReviewBundleSeller);
  const [note, setNote] = useState(row.adminNote ?? "");
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (action: BundleSellerReview) => review({ data: { userId: row.userId, action, note } }),
    onSuccess: () => { setError(null); qc.invalidateQueries({ queryKey: ["admin-bundle-sellers"] }); },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't save that review."),
  });
  const act = (action: BundleSellerReview) => {
    const problem = bundleSellerReviewProblem(action, note);
    if (problem) { setError(problem); return; }
    save.mutate(action);
  };
  return (
    <Card>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,0.8fr)]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-full bg-primary/10 text-primary"><PackageCheck className="h-5 w-5" /></div>
            <div><h3 className="font-display text-xl font-bold">{row.handle}</h3><p className="text-xs text-muted-foreground">Applied {fmtAgo(row.requestedAt)}</p></div>
            <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] uppercase">{BUNDLE_SELLER_STATUS_LABEL[row.status]}</span>
          </div>
          {row.stats ? <p className="mt-3 text-sm text-muted-foreground">Score {row.stats.score} · {row.stats.trades} completed trades · {Math.round(row.stats.completionRate * 100)}% completion · average release {row.stats.avgReleaseMin == null ? "—" : `${Math.round(row.stats.avgReleaseMin)} min`}</p> : null}
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {BUNDLES.map((b, i) => {
              const c = row.coverage[i]!;
              return <div key={b.id} className="rounded-sm border border-border p-3 text-sm"><p className="font-semibold text-foreground">{b.name}: {c.listed}/{c.total} coin-networks listed</p>{c.missing.length ? <p className="mt-1 text-xs text-muted-foreground">Missing: {c.missing.join(", ")}</p> : <p className="mt-1 text-xs text-primary">All items have an active ad. Live funds still need checking.</p>}</div>;
            })}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">Active sell ads: {row.activeAssets.length ? row.activeAssets.join(", ") : "none"}. Native ETH on Ethereum and Base is not yet a network-aware P2P delivery option.</p>
          {row.reviewedBy && row.reviewedAt ? <p className="mt-2 text-xs text-muted-foreground">Last review: {row.reviewedBy}, {new Date(row.reviewedAt).toLocaleString()}</p> : null}
        </div>
        <div className="space-y-3">
          <label className="block text-sm font-medium">Team note <span className="font-normal text-muted-foreground">(shown to the seller; required to pause or decline)</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={4} maxLength={1000} className={`${inputCls} mt-1`} />
          </label>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={save.isPending || row.status === "approved"} onClick={() => act("approve")}>{save.isPending && save.variables === "approve" ? "Saving…" : "Approve"}</Button>
            <Button size="sm" variant="outline" disabled={save.isPending || row.status === "paused"} onClick={() => act("pause")}>Pause</Button>
            <Button size="sm" variant="outline" disabled={save.isPending || row.status === "declined"} onClick={() => act("decline")}>Decline</Button>
          </div>
          <p className="text-xs text-muted-foreground">Approving does not open sales or guarantee an order. Funding, exact quotes and delivery remain separate checks.</p>
        </div>
      </div>
    </Card>
  );
}
