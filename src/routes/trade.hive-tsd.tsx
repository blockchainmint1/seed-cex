import { createFileRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

// Deliberately separate from PAIRS and TradeTerminal: no token exists yet.
export const Route = createFileRoute("/trade/hive-tsd")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "HIVE / TSD Order Book Preview — Seeds" },
      { name: "description", content: "Unlisted preview of the upcoming HIVE / Texas Stable Dollar market on Seeds. Trading is not open." },
      { name: "robots", content: "noindex,nofollow,noarchive" },
      { property: "og:title", content: "HIVE / TSD Order Book Preview — Seeds" },
      { property: "og:description", content: "Upcoming TXC Omni token market. Preview only; no orders or payments." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: HiveMarketPreview,
});

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-sm border border-border bg-surface">
      <h2 className="border-b border-border px-4 py-2.5 font-display text-[11px] font-bold tracking-[0.18em] uppercase">{title}</h2>
      {children}
    </section>
  );
}

function HiveMarketPreview() {
  return (
    <div className="mx-auto max-w-7xl px-5 py-8">
      <p role="status" className="mb-6 rounded-sm border border-warn/50 bg-warn/10 px-4 py-3 text-sm">
        Unlisted preview — HIVE has not been created yet. Trading is disabled; no orders or payments can be made here.
      </p>
      <div className="flex flex-wrap items-end gap-x-10 gap-y-4 border-b border-border pb-6">
        <div>
          <p className="font-mono text-[10px] tracking-[0.24em] text-muted-foreground uppercase">Pair</p>
          <h1 className="font-display text-2xl font-black tracking-tight">HIVE / TSD market</h1>
          <p className="mt-2 text-xs text-muted-foreground">Upcoming TXC Omni property</p>
        </div>
        {["Last price", "24h change", "24h volume"].map((label) => (
          <div key={label}>
            <p className="font-mono text-[10px] tracking-[0.18em] text-muted-foreground uppercase">{label}</p>
            <p className="text-2xl text-muted-foreground">—</p>
          </div>
        ))}
        <span className="rounded-sm border border-border px-3 py-1.5 font-mono text-[10px] tracking-[0.16em] text-muted-foreground uppercase lg:ml-auto">Not open yet</span>
      </div>
      <p className="mt-4 max-w-3xl text-sm leading-relaxed text-muted-foreground">
        HIVE will trade against the Texas Stable Dollar (TSD). Prices will be quoted in TSD per HIVE.
        The HIVE property number and token details are pending creation and verification.
      </p>
      <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_320px_300px]">
        <div className="min-w-0 space-y-4">
          <Panel title="Price">
            <div className="flex min-h-56 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
              <p>No price history yet</p>
              <p className="text-xs">The chart will begin with the first completed HIVE trade.</p>
            </div>
          </Panel>
          <Panel title="Your fills"><p className="p-4 text-sm text-muted-foreground">HIVE trading has not opened.</p></Panel>
          <Panel title="Your open orders"><p className="p-4 text-sm text-muted-foreground">Orders cannot be placed during this preview.</p></Panel>
        </div>
        <div className="min-w-0 space-y-4">
          <Panel title="Order book">
            <div className="overflow-x-auto">
              <table className="w-full text-right font-mono text-[10px]">
                <caption className="sr-only">HIVE / TSD order book preview</caption>
                <thead className="text-muted-foreground"><tr>
                  <th className="px-3 py-3 font-normal">Price (TSD)</th>
                  <th className="px-3 py-3 font-normal">HIVE</th>
                  <th className="px-3 py-3 font-normal">Total (TSD)</th>
                </tr></thead>
                <tbody>
                  <tr><td colSpan={3} className="h-32 px-4 text-center text-muted-foreground">No sell orders — market not open</td></tr>
                  <tr className="border-y border-border"><td colSpan={3} className="px-4 py-3 text-center text-muted-foreground">Last price —</td></tr>
                  <tr><td colSpan={3} className="h-32 px-4 text-center text-muted-foreground">No buy orders — market not open</td></tr>
                </tbody>
              </table>
            </div>
          </Panel>
          <Panel title="Recent trades"><p className="p-4 text-sm text-muted-foreground">No trades yet. No sample activity is shown.</p></Panel>
        </div>
        <Panel title="Place order">
          <div className="space-y-4 p-4">
            <p className="text-sm text-muted-foreground">Order entry will open only after the HIVE token and market setup are verified.</p>
            <fieldset disabled className="space-y-4">
              <legend className="sr-only">Unavailable HIVE order entry</legend>
              <label className="block text-xs text-muted-foreground">Price (TSD per HIVE)
                <input type="text" disabled placeholder="Not available yet" className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm disabled:opacity-60" />
              </label>
              <label className="block text-xs text-muted-foreground">Amount (HIVE)
                <input type="text" disabled placeholder="Not available yet" className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm disabled:opacity-60" />
              </label>
              <Button disabled className="w-full">Buy HIVE — not open</Button>
              <Button disabled variant="outline" className="w-full">Sell HIVE — not open</Button>
            </fieldset>
            <p className="text-xs leading-relaxed text-muted-foreground">Preview only. This page does not connect to a wallet, reserve coins, or submit an order.</p>
          </div>
        </Panel>
      </div>
    </div>
  );
}