import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { AlertTriangle, RefreshCw, Search, Send, Mail, MessageCircle } from "lucide-react";
import { getAdminIssues, addAdminIssueNote, checkAdminIssuePayments, askToFinishIssue, callOffIssue, setIssueCause } from "@/lib/admin-issues.functions";
import { CAUSES, type CauseId } from "@/lib/trade-issues/diagnose";
import { Button } from "@/components/ui/button";
import { MemberContactComposer } from "@/components/admin/MemberContactComposer";
import { MemberAddressesDialog } from "@/components/admin/MemberAddressesDialog";
import { HeldPaymentsPanel } from "@/components/admin/HeldPaymentsPanel";
import { ReplaceDeadPayment } from "@/components/admin/ReplaceDeadPayment";
import { CloseUnpayableTrade } from "@/components/admin/CloseUnpayableTrade";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getChain, getLeg, type LegId } from "@/lib/chains";

export const Route = createFileRoute("/_authenticated/admin/issues")({
  staticData: { sitemap: false },
  head: () => ({ meta: [
    { title: "Team Issues — Seeds admin" }, { name: "description", content: "Review held Seeds trades, payment evidence and team follow-up." },
    { property: "og:title", content: "Team Issues — Seeds admin" }, { property: "og:description", content: "Held trades and team payment review." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }, { name: "robots", content: "noindex" },
  ] }), component: IssuesPage,
});

type Issue = Awaited<ReturnType<typeof getAdminIssues>>["rows"][number];

function IssuesPage() {
  const load = useServerFn(getAdminIssues);
  const q = useQuery({ queryKey: ["admin-issues"], queryFn: () => load(), refetchInterval: 60_000, retry: false });
  const [search, setSearch] = useState("");
  const rows = (q.data?.rows ?? []).filter((r) => `${r.id} ${r.pair} ${r.maker.name} ${r.maker.id} ${r.taker.name} ${r.taker.id}`.toLowerCase().includes(search.toLowerCase()));
  return <section className="min-w-0 space-y-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="font-display text-2xl font-bold">Team issues</h2><p className="mt-1 text-sm text-muted-foreground">{q.data ? `${q.data.total} trades need attention` : "Checking held trades…"}</p></div>
      <Button variant="outline" disabled={q.isFetching} onClick={() => void q.refetch()}><RefreshCw className="h-4 w-4" />Refresh</Button>
    </header>
    <label className="flex items-center gap-2 border-b border-border pb-3"><Search className="h-4 w-4 text-muted-foreground" /><input aria-label="Search issues" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Trade ID, member or market" className="min-w-0 flex-1 bg-transparent text-sm outline-none" /></label>
    {q.error ? <p role="alert" className="text-sm text-destructive">{q.error.message}</p> : null}
    {q.isPending ? <p className="text-sm text-muted-foreground">Loading issues…</p> : !rows.length ? <p className="text-sm text-muted-foreground">{search ? "No matching issues." : "No held trades."}</p> : rows.map((r) => <IssueRow key={r.id} issue={r} />)}
    {q.data && q.data.total > q.data.rows.length ? <p className="text-sm text-muted-foreground">Showing the oldest {q.data.rows.length} of {q.data.total} issues.</p> : null}
    <HeldPaymentsPanel />
  </section>;
}

function IssueRow({ issue: r }: { issue: Issue }) {
  const qc = useQueryClient();
  const save = useServerFn(addAdminIssueNote);
  const check = useServerFn(checkAdminIssuePayments);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checks, setChecks] = useState<Awaited<ReturnType<typeof checkAdminIssuePayments>> | null>(null);
  const [contact, setContact] = useState<{ member: Issue["maker"]; channel: "email" | "telegram" } | null>(null);
  const [addressMember, setAddressMember] = useState<{ userId: string; name: string } | null>(null);
  return <article className="border-b border-border pb-6">
    <div className="flex flex-wrap items-center gap-2"><AlertTriangle className="h-4 w-4 text-destructive" /><h3 className="font-semibold">{r.pair.replaceAll("_", " / ")}</h3><span className="text-xs text-destructive">{r.status === "disputed" ? "On hold" : "Delayed"}</span><code className="ml-auto break-all text-xs text-muted-foreground">{r.id}</code></div>
    {r.caseFile ? <CaseFileBox issue={r} /> : <p className="mt-2 text-sm">{r.reason}</p>}
    <p className="mt-1 text-xs text-muted-foreground">Matched {new Date(r.createdAt).toLocaleString()}</p>
    <div className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="text-xs text-muted-foreground"><th className="pb-2 pr-4">Paying member</th><th className="pb-2 pr-4">Payment owed</th><th className="pb-2">Payment evidence</th></tr></thead><tbody>{r.legs.map((l) => {
      const c = checks?.find((x) => x.leg === l.leg);
      const def = getLeg(l.leg as LegId);
      const network = l.network ?? def.chain ?? def.evmChains?.[0] ?? "txc";
      const base = getChain(network as never).explorer.replace(/\/address\/$/, "/tx/");
      return <tr key={l.leg} className="border-t border-border align-top"><td className="py-3 pr-4">{l.payer.id ? <Button variant="link" className="h-auto max-w-full justify-start whitespace-normal p-0 text-left" title={`Show ${l.payer.name}'s trading pocket addresses`} onClick={() => { if (l.payer.id) setAddressMember({ userId: l.payer.id, name: l.payer.name }); }}>{l.payer.name}</Button> : <p>{l.payer.name}</p>}<code className="block text-[10px] text-muted-foreground">{l.payer.id?.slice(0, 8)}</code></td><td className="whitespace-nowrap py-3 pr-4 tabular-nums">{l.amount.toLocaleString(undefined, { maximumFractionDigits: 8 })} {l.symbol}</td><td className="py-3">
        <p className={l.txid ? "text-primary" : "text-destructive"}>{c ? c.rejected ? "Rejected by network" : c.found === true ? `${c.confirmations ?? 0} confirmations` : c.recorded ? c.found === false ? "Not found — review required" : "Network could not confirm" : "No recorded payment" : l.confirmedAt ? "Confirmed" : l.txid ? l.evidenceOnly ? "Approval has transaction — result missing" : "Payment recorded; awaiting verification" : "Not paid"}</p>
        {l.txid ? <a href={`${base}${l.txid}`} target="_blank" rel="noreferrer" className="mt-1 block break-all font-mono text-xs text-primary underline">{l.txid.slice(0, 12)}…{l.txid.slice(-8)}</a> : <p className="mt-1 max-w-sm text-xs text-muted-foreground">{l.approvalError || "No usable payment reference. Owner authorization must be checked before sending."}</p>}
        {l.archivedTxid ? <p className="mt-1 max-w-sm text-xs text-muted-foreground">An earlier payment ({l.archivedTxid.slice(0, 12)}…) was proved dead and archived by the team. This side needs one fresh payment.</p> : null}
      </td></tr>;
    })}</tbody></table></div>
    <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={async () => { setBusy(true); setError(null); try { setChecks(await check({ data: { tradeId: r.id } })); } catch (e) { setError(e instanceof Error ? e.message : "Payment check failed."); } finally { setBusy(false); } }}><RefreshCw className="h-3 w-3" />Check payments</Button>
      {[r.maker, r.taker].map((m) => <div key={m.id} className="flex items-center gap-1"><Button variant="link" className="ml-2 h-auto max-w-full whitespace-normal p-0 text-xs" disabled={!m.id} title={`Show ${m.name}'s trading pocket addresses`} onClick={() => { if (m.id) setAddressMember({ userId: m.id, name: m.name }); }}>{m.name}</Button><Button size="icon" variant="ghost" aria-label={`Email ${m.name}`} title={`Email ${m.name}`} disabled={!m.email} onClick={() => setContact({ member: m, channel: "email" })}><Mail className="h-4 w-4" /></Button><Button size="icon" variant="ghost" aria-label={`Message ${m.name} on Telegram`} title={`Telegram ${m.name}`} disabled={!m.telegram} onClick={() => setContact({ member: m, channel: "telegram" })}><MessageCircle className="h-4 w-4" /></Button></div>)}
    </div>
    <details className="mt-4"><summary className="cursor-pointer text-sm font-medium">Review notes ({r.notes.length})</summary><div className="mt-3 space-y-3">{r.notes.map((n, i) => <div key={`${n.at}-${i}`} className="border-l-2 border-border pl-3"><p className="whitespace-pre-wrap text-sm">{n.body}</p><p className="text-xs text-muted-foreground">{new Date(n.at).toLocaleString()}</p></div>)}<form className="flex flex-col items-end gap-2" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(null); try { await save({ data: { tradeId: r.id, body: note } }); setNote(""); await qc.invalidateQueries({ queryKey: ["admin-issues"] }); } catch (x) { setError(x instanceof Error ? x.message : "Couldn't save note."); } finally { setBusy(false); } }}><textarea aria-label="Review note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={3} placeholder="Team review note" className="w-full rounded-md border border-input bg-background p-3 text-sm" /><Button type="submit" size="sm" disabled={busy || !note.trim()}><Send className="h-3 w-3" />Save note</Button></form></div></details>
    {error ? <p role="alert" className="mt-2 text-sm text-destructive">{error}</p> : null}
    <MemberAddressesDialog member={addressMember} onClose={() => setAddressMember(null)} />
    <Dialog open={!!contact} onOpenChange={(open) => { if (!open) setContact(null); }}><DialogContent><DialogHeader><DialogTitle>Contact {contact?.member.name}</DialogTitle></DialogHeader>{contact?.member.id ? <MemberContactComposer key={`${contact.member.id}-${contact.channel}`} userId={contact.member.id} name={contact.member.name} channel={contact.channel} contact={{ email: contact.member.email, telegram: contact.member.telegram }} onCancel={() => setContact(null)} /> : null}</DialogContent></Dialog>
  </article>;
}

function CaseFileBox({ issue: r }: { issue: Issue }) {
  const qc = useQueryClient();
  const ask = useServerFn(askToFinishIssue);
  const off = useServerFn(callOffIssue);
  const setCause = useServerFn(setIssueCause);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const f = r.caseFile;
  if (!f) return null;
  const current = (r.confirmedCause ?? f.cause) as CauseId;
  const run = async (fn: () => Promise<{ ok: boolean; message: string }>) => {
    setBusy(true); setResult(null);
    try { setResult(await fn()); await qc.invalidateQueries({ queryKey: ["admin-issues"] }); }
    catch (e) { setResult({ ok: false, message: e instanceof Error ? e.message : "That didn't work. Try again." }); }
    finally { setBusy(false); }
  };
  return <div className="mt-3 rounded-md border border-border bg-muted/40 p-4">
    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Case file · {CAUSES[current].label}{r.confirmedCause ? " (confirmed by team)" : " (detected)"}</p>
    <p className="mt-2 text-sm">{f.summary}</p>
    <p className="mt-2 text-sm"><span className="font-semibold">Next step: </span>{f.nextStep}</p>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {f.action.kind === "ask_to_finish" ? <Button size="sm" disabled={busy} onClick={() => void run(() => ask({ data: { tradeId: r.id } }))}><Send className="h-3 w-3" />Ask to finish</Button> : null}
      {f.action.kind === "call_off" ? <Button size="sm" disabled={busy} onClick={() => { if (window.confirm("Restart this trade under both members' original approved terms? Seeds will first verify that nothing was signed and both pockets can still pay.")) void run(() => ask({ data: { tradeId: r.id } })); }}><Send className="h-3 w-3" />Restart with original approvals</Button> : null}
      {f.action.kind === "call_off" ? <Button size="sm" variant="outline" disabled={busy} onClick={() => { if (window.confirm("Call this trade off? Nothing was sent by either side.")) void run(() => off({ data: { tradeId: r.id } })); }}>Call off</Button> : null}
      {r.canReplaceDead ? <ReplaceDeadPayment tradeId={r.id} onResult={setResult} /> : null}
      {r.canCloseUnpayable ? <CloseUnpayableTrade tradeId={r.id} onResult={setResult} /> : null}
      <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">What went wrong
        <select aria-label="What went wrong" value={current} disabled={busy} className="rounded-md border border-input bg-background px-2 py-1 text-sm text-foreground"
          onChange={(e) => void run(async () => { await setCause({ data: { tradeId: r.id, cause: e.target.value as CauseId } }); return { ok: true, message: "Cause saved for the lessons report." }; })}>
          {(Object.keys(CAUSES) as CauseId[]).map((id) => <option key={id} value={id}>{CAUSES[id].label}</option>)}
        </select></label>
    </div>
    {result ? <p role="status" className={`mt-2 text-sm ${result.ok ? "text-primary" : "text-destructive"}`}>{result.message}</p> : null}
  </div>;
}
