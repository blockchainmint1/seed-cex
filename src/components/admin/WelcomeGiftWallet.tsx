import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Copy, ExternalLink, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, Note, Toggle, fieldLabel, inputCls } from "@/components/account/ui";
import { Loading } from "@/components/admin/ui";
import { getWelcomeGiftStatus, saveWelcomeGiftSettings } from "@/lib/welcome-gift/admin.functions";
import { giftSettingsProblem, WELCOME_GIFT_TXC, type GiftWalletStatus } from "@/lib/welcome-gift/rules";
import { fmtAgo } from "@/lib/format";

export function WelcomeGiftWallet() {
  const load = useServerFn(getWelcomeGiftStatus);
  const save = useServerFn(saveWelcomeGiftSettings);
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["admin-welcome-gifts"], queryFn: () => load(), retry: false });
  return (
    <Card title="New-member TXC gifts">
      {query.isPending ? <Loading /> : query.error || !query.data ? <p role="alert" className="text-sm text-destructive">Couldn't load welcome gifts. Refresh to retry.</p> : (
        <WelcomeGiftWalletView data={query.data} onSave={async (enabled, dailyBudgetTxc) => {
          await save({ data: { enabled, dailyBudgetTxc } });
          await queryClient.invalidateQueries({ queryKey: ["admin-welcome-gifts"] });
        }} />
      )}
    </Card>
  );
}

export function WelcomeGiftWalletView({ data, onSave }: { data: GiftWalletStatus; onSave: (enabled: boolean, budget: number) => Promise<void> }) {
  const [enabled, setEnabled] = useState(data.enabled);
  const [budget, setBudget] = useState(String(data.dailyBudgetTxc));
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  useEffect(() => { setEnabled(data.enabled); setBudget(String(data.dailyBudgetTxc)); }, [data.enabled, data.dailyBudgetTxc]);
  const amount = budget.trim() ? Number(budget) : NaN;
  const problem = giftSettingsProblem(enabled, amount, data.reviewed, data.configured);
  const dirty = enabled !== data.enabled || amount !== data.dailyBudgetTxc;

  async function submit() {
    if (problem || busy || !dirty) return;
    setBusy(true); setNotice(null);
    try { await onSave(enabled, amount); setNotice({ error: false, text: "Welcome-gift settings saved." }); }
    catch (error) { setNotice({ error: true, text: error instanceof Error ? error.message : "Couldn't save welcome gifts." }); }
    finally { setBusy(false); }
  }
  async function copyAddress() {
    if (!data.address) return;
    try { await navigator.clipboard.writeText(data.address); setCopied(true); setTimeout(() => setCopied(false), 1500); }
    catch { setNotice({ error: true, text: "Couldn't copy. Select the address to copy it." }); }
  }
  return (
    <div className="min-w-0 space-y-4">
      <p className="text-sm">{WELCOME_GIFT_TXC} TXC to a new member's first linked TXC pocket, for TSD network fees. Paid from Seeds' separate gift wallet.</p>
      {!data.reviewed ? <Note tone="warn">Automatic gifts are off until independent security review is complete.</Note> : null}
      {data.walletNote ? <Note tone="error">{data.walletNote}</Note> : !data.configured ? (
        <Note tone="info">The dedicated gift wallet still needs secure setup. No funding address is available yet.</Note>
      ) : data.address ? (
        <div className="space-y-2">
          <span className={fieldLabel}>Funding address · TXC only</span>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="min-w-0 font-mono text-xs break-all">{data.address}</span>
            <Button size="sm" variant="outline" onClick={copyAddress}><Copy aria-hidden />{copied ? "Copied" : "Copy address"}</Button>
          </div>
          <p className="text-sm"><b className="num">{data.balanceTxc?.toLocaleString("en-US", { maximumFractionDigits: 8 }) ?? "—"} TXC</b> confirmed in the gift wallet. Sending fees are extra.</p>
        </div>
      ) : null}
      <dl className="grid grid-cols-3 gap-3 border-y border-border py-3">
        {[{ label: "Waiting", value: data.pending }, { label: "Delivered", value: data.confirmed }, { label: "Needs review", value: data.needsReview }].map((metric) => (
          <div key={metric.label} className="min-w-0"><dt className="text-xs text-muted-foreground">{metric.label}</dt><dd className="num mt-1 text-xl font-semibold">{metric.value.toLocaleString("en-US")}</dd></div>
        ))}
      </dl>
      <Toggle checked={enabled} onChange={setEnabled} label="Automatic welcome gifts" disabled={busy || (!data.reviewed || !data.configured) && !enabled} />
      <div className="flex flex-wrap items-end gap-3">
        <label className="block w-full sm:w-64">
          <span className={fieldLabel}>Daily gift budget · TXC</span>
          <input aria-label="Daily gift budget in TXC" type="number" min={0} step={1} value={budget} disabled={busy} onChange={(event) => setBudget(event.target.value)} className={`${inputCls} mt-1`} />
        </label>
        <Button size="sm" disabled={busy || !dirty || !!problem} onClick={submit}><Save aria-hidden />{busy ? "Saving…" : "Save gift settings"}</Button>
      </div>
      <p className="text-xs text-muted-foreground">Whole TXC only, across the last 24 hours. Zero pauses new gifts. Relinking or moving a wallet does not earn another gift; older links are not included.</p>
      {dirty && problem ? <Note tone="error">{problem}</Note> : null}
      {notice ? <Note tone={notice.error ? "error" : "ok"}>{notice.text}</Note> : null}
      <div className="min-w-0 border-t border-border pt-3">
        <h4 className="text-sm font-semibold">Recent gifts</h4>
        {data.recent.length === 0 ? <p className="mt-2 text-xs text-muted-foreground">No welcome gifts queued yet.</p> : (
          <ul className="mt-2 divide-y divide-border">
            {data.recent.map((gift) => (
              <li key={gift.id} className="min-w-0 space-y-1 py-2 text-xs">
                <div className="flex flex-wrap items-baseline justify-between gap-2"><b className="break-all">{gift.member}</b><span className="text-muted-foreground">1 TXC · {gift.status.replaceAll("_", " ")} · {fmtAgo(gift.at)}</span></div>
                <p className="font-mono break-all">{gift.address}</p>
                {gift.txid ? <a href={`https://mempool.texitcoin.org/tx/${gift.txid}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary underline underline-offset-2">View transaction <ExternalLink aria-hidden className="h-3 w-3" /></a> : null}
                {gift.note ? <p className="text-muted-foreground">{gift.note}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}