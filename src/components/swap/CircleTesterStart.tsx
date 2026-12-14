import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import type { BridgePreview } from "@/lib/bridge";
import { getCircleStartStatus, requestMyEvmBridge } from "@/lib/evm-bridge/evm-bridge.functions";
import { shortTermsHash } from "@/lib/evm-bridge/rules";

type Pair = { originNetwork: "ethereum" | "base"; destinationNetwork: "ethereum" | "base"; tokenIn: string; tokenOut: string };

/** Circle start button, shown only when the server says this member may start one (testers during the tester opening). */
export function CircleTesterStart({ pair, amount, preview, signedIn }: { pair: Pair; amount: string; preview: BridgePreview; signedIn: boolean }) {
  const qc = useQueryClient();
  const status = useServerFn(getCircleStartStatus);
  const start = useServerFn(requestMyEvmBridge);
  const [agreed, setAgreed] = useState(false);
  const { data } = useQuery({ queryKey: ["circle-start-status"], queryFn: () => status(), enabled: signedIn, staleTime: 60_000 });
  const run = useMutation({
    mutationFn: () => start({ data: { provider: "circle", pair, amount, shownOut: preview.minimumOut } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["evm-bridges"] }); },
  });
  if (!signedIn || !data?.canStart) return null;
  if (run.data) {
    return (
      <div className="mt-2 space-y-1 rounded-sm border border-primary/40 bg-primary/10 p-3 text-xs text-foreground">
        <p className="font-semibold">Waiting for your Approve tap in Telegram.</p>
        <p>{amount} USDC on {pair.originNetwork} → at least {run.data.minimumOut} USDC on {pair.destinationNetwork}, from and to your own pocket <span className="font-mono">{run.data.pocket}</span>.</p>
        <p>Terms code: <span className="font-mono">{shortTermsHash(run.data.termsHash)}</span> — the Telegram message must show the same code. Full: <span className="break-all font-mono">{run.data.termsHash}</span></p>
        <p className="text-muted-foreground">Nothing is signed until you approve. Progress shows in My swaps.</p>
      </div>
    );
  }
  return (
    <div className="mt-2 space-y-2 rounded-sm border border-border p-3 text-xs">
      <p className="font-semibold text-foreground">Beta testers: send this through Circle</p>
      <p className="text-muted-foreground">Circle burns your USDC on {pair.originNetwork} and Seeds mints it to your own pocket on {pair.destinationNetwork}. Once burned it can't be undone; it arrives after Circle's confirmation (usually 15–20 minutes from Ethereum). Network fees are separate.</p>
      <label className="flex items-start gap-2 text-foreground">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5" />
        I understand this is a beta-tester transfer of real coins.
      </label>
      <Button type="button" size="sm" disabled={!agreed || run.isPending} onClick={() => run.mutate()}>
        {run.isPending ? "Preparing…" : `Start Circle transfer of ${amount} USDC`}
      </Button>
      {run.error ? <p role="alert" className="text-destructive">{run.error instanceof Error ? run.error.message : "Could not start. Nothing was sent."}</p> : null}
    </div>
  );
}
