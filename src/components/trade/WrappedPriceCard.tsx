import { useQuery } from "@tanstack/react-query";
import { getWrappedGap } from "@/lib/wrapped-route/gap.functions";
import { fmtPrice } from "@/lib/format";

/** Seeds price vs the wrapped coin's Uniswap pool (wTXC / wISK / wZCU). Display only. */
export function WrappedPriceCard({ coin }: { coin: "TXC" | "ISK" | "ZCU" }) {
  const q = useQuery({ queryKey: ["wrapped-gap", coin], queryFn: () => getWrappedGap({ data: { coin } }), refetchInterval: 60_000 });
  const g = q.data;
  const px = (v: number | null) => (v == null ? "—" : `$${fmtPrice(v, 5)}`);
  const edge = (v: number | null) => (v == null ? "" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`);
  return (
    <section className="rounded-sm border border-border bg-surface p-3" aria-label={`Seeds vs Uniswap ${coin}`}>
      <div className="flex items-center justify-between">
        <h3 className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">Seeds vs Uniswap (w{coin})</h3>
        <span className="font-mono text-[10px] text-muted-foreground">per ${g?.referenceUsd ?? 100} trade</span>
      </div>
      {q.isLoading ? (
        <p className="mt-2 text-xs text-muted-foreground">Checking prices…</p>
      ) : !g ? (
        <p className="mt-2 text-xs text-muted-foreground">Prices unavailable right now.</p>
      ) : (
        <table className="mt-2 w-full font-mono text-xs">
          <thead>
            <tr className="text-muted-foreground"><th className="text-left font-normal"></th><th className="text-right font-normal">Seeds</th><th className="text-right font-normal">Uniswap</th><th className="text-right font-normal">Gap</th></tr>
          </thead>
          <tbody>
            <tr><td>Buy</td><td className="text-right">{px(g.seedsAsk)}</td><td className="text-right">{px(g.poolBuyCost)}</td><td className="text-right">{edge(g.buyEdgePct)}</td></tr>
            <tr><td>Sell</td><td className="text-right">{px(g.seedsBid)}</td><td className="text-right">{px(g.poolSellProceeds)}</td><td className="text-right">{edge(g.sellEdgePct)}</td></tr>
          </tbody>
        </table>
      )}
      {g ? (
        <p className="mt-2 text-[11px] text-muted-foreground">
          Best to buy: {g.bestBuy === "pool" ? "Uniswap" : g.bestBuy === "seeds" ? "Seeds" : "unknown"} · Best to sell: {g.bestSell === "pool" ? "Uniswap" : g.bestSell === "seeds" ? "Seeds" : "unknown"}. Uniswap figures assume Seeds' 0% bridge route; Ethereum network fees are extra.
        </p>
      ) : null}
    </section>
  );
}
