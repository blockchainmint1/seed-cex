import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { closeUnpayableIssueTrade } from "@/lib/admin-issues.functions";
import { proveTwoFactor } from "@/components/account/two-factor";
import { CodeField } from "@/components/account/CodeField";
import { Button } from "@/components/ui/button";

/** Admin → Team issues (audit DN1 follow-up): close a held trade whose owed TXC/ISK amount the network can never carry. Never sends. */
export function CloseUnpayableTrade({ tradeId, onResult }: { tradeId: string; onResult: (r: { ok: boolean; message: string }) => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [txid, setTxid] = useState("");
  const [approval, setApproval] = useState("");
  const [code, setCode] = useState("");
  const close = useServerFn(closeUnpayableIssueTrade);
  const clean = txid.trim().toLowerCase();
  const m = useMutation({
    mutationFn: async () => {
      await proveTwoFactor(code);
      return close({ data: { tradeId, conflictTxid: clean, ownerApproval: approval.trim() } });
    },
    onSuccess: (r) => {
      onResult(r);
      if (r.ok) { setOpen(false); setTxid(""); setApproval(""); }
      setCode("");
      void qc.invalidateQueries({ queryKey: ["admin-issues"] });
    },
    onError: (e) => { setCode(""); onResult({ ok: false, message: e instanceof Error ? e.message : "Nothing was changed. Try again." }); },
  });
  if (!open) return <Button size="sm" variant="outline" onClick={() => setOpen(true)} data-testid="close-unpayable-open">Close unpayable trade</Button>;
  return (
    <div className="mt-3 w-full space-y-3 rounded-sm border border-border bg-background p-3 text-sm" data-testid="close-unpayable-panel">
      <p>
        The amount still owed on this trade is smaller than the smallest payment its network accepts, so it can never be sent. Closing ends the trade for good: nothing is sent, the side that was already paid stays as it is, and the coins set aside for the unpayable side are freed. Both members are told, and the member who already paid is told their coins stay with the receiver. Seeds first checks its own node the same way as for a dead payment: paste the id of the confirmed transaction that spent the old payment's coin. This can be done once per trade and can't be undone. If this is your own trade, another admin has to do it.
      </p>
      <label className="block text-xs font-medium text-muted-foreground" htmlFor={`close-unpayable-${tradeId}`}>Transaction that spent the old payment's coin</label>
      <input id={`close-unpayable-${tradeId}`} value={txid} onChange={(e) => setTxid(e.target.value)} spellCheck={false} autoComplete="off" placeholder="64-character transaction id"
        className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs" />
      <label className="block text-xs font-medium text-muted-foreground" htmlFor={`close-unpayable-approval-${tradeId}`}>Owner's approval (who approved closing it, and when)</label>
      <input id={`close-unpayable-approval-${tradeId}`} value={approval} onChange={(e) => setApproval(e.target.value)} maxLength={500} autoComplete="off" placeholder="For example: Bobby, Dec 19 2026: Yes, close it"
        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
      <CodeField id={`close-unpayable-code-${tradeId}`} value={code} onChange={setCode} />
      <div className="flex gap-2">
        <Button size="sm" disabled={m.isPending || code.length !== 6 || approval.trim().length < 10 || !/^[a-f0-9]{64}$/.test(clean)} onClick={() => m.mutate()}>{m.isPending ? "Checking with the node…" : "Check and close the trade"}</Button>
        <Button size="sm" variant="ghost" disabled={m.isPending} onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </div>
  );
}
