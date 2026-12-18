import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { getHeldSignedPayments, releaseRefusedPayment } from "@/lib/admin-issues.functions";
import { proveTwoFactor } from "@/components/account/two-factor";
import { CodeField } from "@/components/account/CodeField";
import { Button } from "@/components/ui/button";

type Held = Awaited<ReturnType<typeof getHeldSignedPayments>>[number];

/** Admin → Team issues (audit SI3): signed payments still holding coins, with a supervised release for ones the node refuses for good. */
export function HeldPaymentsPanel() {
  const load = useServerFn(getHeldSignedPayments);
  const q = useQuery({ queryKey: ["admin-held-payments"], queryFn: () => load(), refetchInterval: 120_000, retry: false });
  return (
    <section className="space-y-3 border-t border-border pt-6" data-testid="held-payments">
      <div>
        <h3 className="font-display text-xl font-bold">Payments holding coins</h3>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Signed TXC, ISK and Litecoin payments that have not reached a final result after 30 minutes. Their coins stay reserved so no other payment can reuse them. Most clear on their own once the payment confirms.
        </p>
      </div>
      {q.error ? <p role="alert" className="text-sm text-destructive">{q.error.message}</p> : null}
      {q.isPending ? <p className="text-sm text-muted-foreground">Checking…</p>
        : !q.data?.length ? <p className="text-sm text-muted-foreground">No payment is holding coins right now.</p>
        : q.data.map((p) => <HeldRow key={`${p.chain}-${p.txid}`} p={p} />)}
    </section>
  );
}

function HeldRow({ p }: { p: Held }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const release = useServerFn(releaseRefusedPayment);
  const m = useMutation({
    mutationFn: async () => {
      if (p.chain === "ltc") throw new Error("Litecoin payments settle on confirmations only.");
      await proveTwoFactor(code);
      return release({ data: { chain: p.chain, txid: p.txid } });
    },
    onSuccess: (r) => {
      toast.success("Coins released", { description: `The network refuses this payment for good (${r.reason}). It will never be sent.` });
      setOpen(false);
      setCode("");
      void qc.invalidateQueries({ queryKey: ["admin-held-payments"] });
    },
    onError: (e) => toast.error("Nothing was released", { description: e instanceof Error ? e.message : "Try again." }),
  });
  return (
    <article className="rounded-sm border border-border p-3 text-sm">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <div className="min-w-0">
          <p className="font-semibold">{p.chain.toUpperCase()} payment · {p.coins} coin{p.coins === 1 ? "" : "s"} held</p>
          <p className="mt-1 break-all font-mono text-xs text-muted-foreground">{p.txid}</p>
          <p className="mt-1 text-xs text-muted-foreground">Signed {new Date(p.createdAt).toLocaleString()} · last checked {p.checkedAt ? new Date(p.checkedAt).toLocaleString() : "not yet"}</p>
        </div>
        {p.chain !== "ltc" && !open ? <Button size="sm" variant="outline" className="shrink-0" onClick={() => setOpen(true)}>Release held coins</Button> : null}
      </div>
      {open ? (
        <div className="mt-3 space-y-3 rounded-sm border border-border bg-background p-3">
          <p>
            Use this only for a payment the network will never accept. Seeds asks its own node: the payment must be unknown to it, refused for a permanent reason, and every held coin must still be unspent. Coins from your own pocket need another admin. The payment is then closed for good and never sent. If any check fails, nothing happens.
          </p>
          <CodeField id={`held-release-${p.txid}`} value={code} onChange={setCode} />
          <div className="flex gap-2">
            <Button size="sm" disabled={m.isPending || code.length !== 6} onClick={() => m.mutate()}>{m.isPending ? "Checking with the node…" : "Check and release"}</Button>
            <Button size="sm" variant="ghost" disabled={m.isPending} onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </div>
      ) : null}
    </article>
  );
}
