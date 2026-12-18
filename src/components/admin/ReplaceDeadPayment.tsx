import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { replaceDeadIssuePayment } from "@/lib/admin-issues.functions";
import { proveTwoFactor } from "@/components/account/two-factor";
import { CodeField } from "@/components/account/CodeField";
import { Button } from "@/components/ui/button";

/** Admin → Team issues (audit SI1 follow-up): archive a payment proved dead so the owing member can approve a fresh one. Never sends. */
export function ReplaceDeadPayment({ tradeId, onResult }: { tradeId: string; onResult: (r: { ok: boolean; message: string }) => void }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [txid, setTxid] = useState("");
  const [code, setCode] = useState("");
  const replace = useServerFn(replaceDeadIssuePayment);
  const clean = txid.trim().toLowerCase();
  const m = useMutation({
    mutationFn: async () => {
      await proveTwoFactor(code);
      return replace({ data: { tradeId, conflictTxid: clean } });
    },
    onSuccess: (r) => {
      onResult(r);
      if (r.ok) { setOpen(false); setTxid(""); }
      setCode("");
      void qc.invalidateQueries({ queryKey: ["admin-issues"] });
    },
    onError: (e) => { setCode(""); onResult({ ok: false, message: e instanceof Error ? e.message : "Nothing was changed. Try again." }); },
  });
  if (!open) return <Button size="sm" variant="outline" onClick={() => setOpen(true)} data-testid="replace-dead-open">Replace dead payment</Button>;
  return (
    <div className="mt-3 w-full space-y-3 rounded-sm border border-border bg-background p-3 text-sm" data-testid="replace-dead-panel">
      <p>
        Use this only when the unconfirmed payment above can never arrive because one of its coins was spent by another confirmed transaction. Paste that other transaction's id. Seeds checks its own node: the old payment must be unknown to it, and the transaction you name must spend the old payment's coin with 6 confirmations. The old payment is then archived for good, once. Nothing is sent: afterwards use Ask to finish, and the owing member approves one fresh payment. If this is your own trade, another admin has to do it.
      </p>
      <label className="block text-xs font-medium text-muted-foreground" htmlFor={`replace-dead-${tradeId}`}>Transaction that spent the old payment's coin</label>
      <input id={`replace-dead-${tradeId}`} value={txid} onChange={(e) => setTxid(e.target.value)} spellCheck={false} autoComplete="off" placeholder="64-character transaction id"
        className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs" />
      <CodeField id={`replace-dead-code-${tradeId}`} value={code} onChange={setCode} />
      <div className="flex gap-2">
        <Button size="sm" disabled={m.isPending || code.length !== 6 || !/^[a-f0-9]{64}$/.test(clean)} onClick={() => m.mutate()}>{m.isPending ? "Checking with the node…" : "Check and archive"}</Button>
        <Button size="sm" variant="ghost" disabled={m.isPending} onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </div>
  );
}
