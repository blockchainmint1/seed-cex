import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Send } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useSession } from "@/hooks/use-session";
import { startWrappedBuySwap, type quoteWrappedBuySwap } from "@/lib/wrapped-route/chain.functions";
import { agreedMinimum } from "@/lib/swap/plan";
import { WRAPPED_NATIVES, type WrappedNative } from "@/lib/wrapped-route/chain-rules";

export type WrappedBuyQuote = Awaited<ReturnType<typeof quoteWrappedBuySwap>>;
const CHOICES = [50, 100, 200, 300];
const fmtNum = (n: number) => (n === 0 ? "0" : n >= 1 ? n.toLocaleString("en-US", { maximumFractionDigits: 4 }) : n.toPrecision(6).replace(/0+$/, ""));

/** TSD -> TXC in one Telegram tap: TSD Bridge + Uniswap into wTXC, then the wTXC bridge unwraps at 0%. */
export function WrappedChainResult({ q, amount, onSent, coin = "TXC", direction = "buy", tokenIn, preCoin }: { q: WrappedBuyQuote; amount: string; onSent?: () => void; coin?: WrappedNative; direction?: "buy" | "sell"; tokenIn?: string; preCoin?: string }) {
  const W = WRAPPED_NATIVES[coin].wrapped;
  const S = q.symbolIn || "TSD";
  const path = preCoin ? `${S} → ETH (${(q as { preProtocol?: string }).preProtocol === "maya" ? "Maya" : "THORChain"}) → ${W} (${q.venueName}) → ${coin}` : S === "TSD" ? `TSD → USDC → ${W} (${q.venueName}) → ${coin}` : S === W ? `${W} → ${coin} (0% unwrap)` : `${S} → ${W} (${q.venueName}) → ${coin}`;
  const { user } = useSession();
  const qc = useQueryClient();
  const [slippage, setSlippage] = useState(100);
  const [confirming, setConfirming] = useState(false);
  const start = useServerFn(startWrappedBuySwap);
  const go = useMutation({
    mutationFn: () => start({ data: { amount, shownOut: q.out, slippageBps: slippage, coin, tokenIn, preCoin } }),
    onSuccess: () => { setConfirming(false); onSent?.(); void qc.invalidateQueries({ queryKey: ["wrapped-chains"] }); if (typeof window !== "undefined") document.getElementById("my-swaps")?.scrollIntoView({ behavior: "smooth", block: "start" }); },
  });
  if (!q.ok) return <p className="rounded-sm border border-border bg-surface p-5 text-sm text-destructive">{q.error}</p>;
  if (direction === "sell") return (
    <div className="space-y-4 border-t border-border py-5">
      <h2 className="font-display text-lg font-bold">{coin} → TSD</h2>
      <p className="text-sm text-muted-foreground">{coin} → {W} (0% wrap) → USDC ({q.venueName}) → TSD Bridge → your own TSD pocket.</p>
      <p className="text-lg font-semibold">About {fmtNum(q.out)} TSD</p>
      <p className="text-sm text-warn">Selling {coin} for TSD here isn't switched on yet. It's waiting on its security review, so there's no Swap button. You can sell {coin} for TSD right now on the {coin}/TSD market instead.</p>
      <Button asChild >{coin === "ISK" ? <Link to="/trade/isk-tsd">Sell {coin} on the {coin}/TSD market</Link> : coin === "ZCU" ? <Link to="/trade/zcu-tsd">Sell {coin} on the {coin}/TSD market</Link> : <Link to="/trade/tsd-txc">Sell {coin} on the {coin}/TSD market</Link>}</Button>
    </div>
  );
  const minOut = agreedMinimum(q.out, slippage);
  return (
    <div className="space-y-4 rounded-sm border border-border bg-surface p-5">
      <h2 className="font-display text-lg font-bold">{S} → {coin} in one tap</h2>
      <p className="font-mono text-xs">Path: {path}, into your {coin} pocket</p>
      <p className="text-xs text-muted-foreground">
        This trade happens on Uniswap, so it counts toward {coin}'s public price and volume. One Telegram tap covers the whole path. If the price moves past your protection, Seeds stops and the coins stay in your pocket.
      </p>
      {!user ? (
        <p className="text-sm text-muted-foreground"><Link to="/auth" search={{ redirect: "/swap" }} className="text-primary underline">Sign in</Link> to swap from your trading pocket.</p>
      ) : (
        <>
          <div className="space-y-2">
            <div className="font-mono text-[11px] tracking-[0.16em] text-muted-foreground uppercase">Price protection</div>
            <div role="radiogroup" aria-label="Price protection" className="flex flex-wrap gap-2">
              {CHOICES.map((b) => (
                <button key={b} type="button" role="radio" aria-checked={slippage === b} onClick={() => setSlippage(b)}
                  className={`rounded-sm border px-3 py-1.5 text-sm ${slippage === b ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:text-foreground"}`}>
                  {b / 100}%
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">You get at least <span className="font-semibold text-foreground tabular-nums">{fmtNum(minOut)} {coin}</span>.</p>
          </div>
          {go.data ? (
            <p role="status" className="flex items-start gap-2 rounded-sm border border-primary/40 bg-primary/10 p-3 text-sm">
              <Send className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              Check Telegram and tap Approve. Nothing moves until you tap it. Progress shows under My swaps.
            </p>
          ) : null}
          {go.error ? <p role="alert" className="text-sm text-destructive">{(go.error as Error).message}</p> : null}
          <Button type="button" className="w-full bg-action text-action-foreground hover:bg-action/90 disabled:opacity-40" disabled={go.isPending} onClick={() => { go.reset(); setConfirming(true); }}>
            Swap {S} → {coin}
          </Button>
        </>
      )}
      <Dialog open={confirming} onOpenChange={(o) => { if (!go.isPending) setConfirming(o); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Swap {S} → {coin}?</DialogTitle>
            <DialogDescription>One Approve tap in Telegram covers the whole path. Nothing moves until you tap it.</DialogDescription>
          </DialogHeader>
          <dl className="space-y-2 text-sm">
            <Line k="You send" v={`${fmtNum(Number(amount))} ${S}`} />
            <Line k="You get about" v={`${fmtNum(q.out)} ${coin}`} />
            <Line k="You get at least" v={`${fmtNum(minOut)} ${coin}`} />
            <Line k="Bridge fee" v="0% to unwrap" />
            <Line k="Lands in" v={`Your own ${coin} pocket`} />
            <Line k="Network fees" v="ETH from your pocket for the Ethereum part" />
          </dl>
          {go.error ? <p role="alert" className="text-sm text-destructive">{(go.error as Error).message}</p> : null}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" disabled={go.isPending} onClick={() => setConfirming(false)}>Not now</Button>
            <Button type="button" className="bg-action text-action-foreground hover:bg-action/90" disabled={go.isPending} onClick={() => go.mutate()}>
              {go.isPending ? "Checking the price…" : "Send to Telegram for approval"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Line({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="text-right font-semibold">{v}</dd>
    </div>
  );
}
