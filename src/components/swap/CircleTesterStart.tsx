import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import type { BridgePreview } from "@/lib/bridge";
import { getCircleStartStatus, requestMyEvmBridge } from "@/lib/evm-bridge/evm-bridge.functions";
import { shortTermsHash } from "@/lib/evm-bridge/rules";

type Pair = { originNetwork: "ethereum" | "base"; destinationNetwork: "ethereum" | "base"; tokenIn: string; tokenOut: string };

/** Circle start button, shown only when the server says this member may start one (testers during the tester opening). */
export function CircleTesterStart({ pair, amount, preview, signedIn, overAvailable = false, provider = "circle" }: { pair: Pair; amount: string; preview: BridgePreview; signedIn: boolean; overAvailable?: boolean; provider?: "circle" | "lifi" }) {
  const lifi = provider === "lifi";
  const name = lifi ? "LI.FI" : "Circle";
  const feeUsd = preview.fees.reduce((sum, f) => sum + (f.usd ?? 0), 0);
  const qc = useQueryClient();
  const status = useServerFn(getCircleStartStatus);
  const start = useServerFn(requestMyEvmBridge);
  const [agreed, setAgreed] = useState(false);
  const { data } = useQuery({ queryKey: ["circle-start-status"], queryFn: () => status(), enabled: signedIn, staleTime: 60_000 });
  const run = useMutation({
    mutationFn: () => start({ data: { provider, pair, amount, shownOut: preview.minimumOut } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["evm-bridges"] }); },
  });
  if (!signedIn || !(lifi ? data?.lifiCanStart : data?.canStart)) return null;
  if (run.data) {
    return (
      <div className="space-y-1 rounded-sm border-2 border-primary bg-primary/10 p-5 text-sm text-foreground">
        <p className="font-semibold">Waiting for your Approve tap in Telegram.</p>
        <p>{amount} USDC on {pair.originNetwork} → at least {run.data.minimumOut} USDC on {pair.destinationNetwork}, from and to your own pocket <span className="font-mono">{run.data.pocket}</span>.</p>
        <p>Terms code: <span className="font-mono">{shortTermsHash(run.data.termsHash)}</span> — the Telegram message must show the same code. Full: <span className="break-all font-mono">{run.data.termsHash}</span></p>
        <p className="text-muted-foreground">Nothing is signed until you approve. Progress shows in My swaps.</p>
      </div>
    );
  }
  return (
    <section aria-label={`${name} transfer`} className="space-y-4 rounded-sm border-2 border-primary bg-surface p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">Send with {name} <span className="ml-1 rounded-sm bg-primary/15 px-1.5 py-0.5 align-middle text-[10px] font-semibold uppercase text-primary">{lifi ? "Beta" : "Beta testers"}</span></h2>
        <span className="text-xs text-muted-foreground">{lifi ? `Backup route · carried by ${preview.rail}` : "Official USDC bridge · no Circle fee"}</span>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 font-mono tabular-nums">
        <div className="min-w-0"><p className="text-xs text-muted-foreground capitalize">{pair.originNetwork}</p><p className="truncate text-2xl font-semibold">{amount} USDC</p></div>
        <span aria-hidden className="text-muted-foreground">→</span>
        <div className="min-w-0 text-right"><p className="text-xs text-muted-foreground capitalize">{pair.destinationNetwork}</p><p className="truncate text-2xl font-semibold text-primary">{preview.minimumOut} USDC</p></div>
      </div>
      <p className="text-xs text-muted-foreground">{lifi
        ? `From and to your own pocket. You get at least ${preview.minimumOut} USDC${feeUsd > 0 ? ` after about $${feeUsd.toFixed(2)} in bridge fees` : ""}${preview.seconds ? `, usually within ${Math.max(1, Math.round(preview.seconds / 60))} minutes` : ""}. The network fee is extra. Once sent it can't be undone.`
        : "From and to your own pocket. Arrives in about 15–20 minutes. Only the network fee is extra. Once sent it can't be undone."}</p>
      <label className="flex items-start gap-2 text-sm text-foreground">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-1" />
        I understand this moves real coins.
      </label>
      <Button type="button" size="lg" className="h-12 w-full rounded-full text-base font-bold" disabled={!agreed || run.isPending || overAvailable} onClick={() => run.mutate()}>
        {run.isPending ? "Preparing…" : `Send ${amount} USDC with ${name}`}
      </Button>
      {overAvailable ? <p role="alert" className="text-sm text-destructive">This is more than you have available to swap. Lower the amount and get a new quote.</p> : null}
      {run.error ? <p role="alert" className="text-sm text-destructive">{run.error instanceof Error ? run.error.message : "Could not start. Nothing was sent."}</p> : null}
    </section>
  );
}
