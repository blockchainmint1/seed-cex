import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, Check, Pause, Pencil, Play, RotateCcw, SlidersHorizontal, Sparkles, Trash2, X, Zap } from "lucide-react";
import { decideAiTrades, editMyAiPlan, getMyAiPlans, getRealStartPreview, retryAiTrades, setAiPlanRealBuying, updateMyAiPlan, type AiRealDay, type MyAiPlan, type RealStartPreview } from "@/lib/ai/ai.functions";
import { aiCoinsQuery } from "@/lib/ai/market";
import { basketTargets } from "@/lib/ai/plan";
import { LOCK_LIMITS } from "@/lib/ai/lock-rules";
import { buyingTileText } from "@/lib/ai/access";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Card, Note, TabTitle, fieldLabel, inputCls } from "@/components/account/ui";
import { CodeField } from "@/components/account/CodeField";
import { proveTwoFactor } from "@/components/account/two-factor";

export const Route = createFileRoute("/_authenticated/account/ai")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "AI strategies — Seeds" },
      { name: "description", content: "See, edit, pause, resume or end your locked Seeds AI plans, switch daily Telegram checks and read each day's plan check." },
      { property: "og:title", content: "AI strategies — Seeds" },
      { property: "og:description", content: "Manage your locked Seeds AI trading plans." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AiTab,
});

const plain = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const STATUS: Record<string, { label: string; cls: string }> = {
  locked: { label: "Live", cls: "bg-primary/15 text-primary" },
  paused: { label: "Paused", cls: "bg-warn/15 text-foreground" },
  ended: { label: "Ended", cls: "bg-muted text-muted-foreground" },
};

function AiTab() {
  const qc = useQueryClient();
  const fetchPlans = useServerFn(getMyAiPlans);
  const update = useServerFn(updateMyAiPlan);
  const edit = useServerFn(editMyAiPlan);
  const q = useQuery({ queryKey: ["ai-my-plans"], queryFn: () => fetchPlans(),
    refetchInterval: (query) => query.state.data?.plans.some((p) => p.realDay && ["approved", "running"].includes(p.realDay.status)) ? 10_000 : false });
  const coins = useQuery(aiCoinsQuery);
  const symbol = (id: string) => (id === "tsd" ? "TSD" : coins.data?.find((c) => c.id === id)?.symbol.toUpperCase() ?? id);
  const refresh = () => qc.invalidateQueries({ queryKey: ["ai-my-plans"] });
  const status = useMutation({ mutationFn: (v: { id: string; status?: "locked" | "paused" | "ended"; telegramDaily?: boolean }) => update({ data: v }), onSuccess: refresh });
  const [editing, setEditing] = useState<MyAiPlan | null>(null);
  const [ending, setEnding] = useState<MyAiPlan | null>(null);
  const [showEnded, setShowEnded] = useState(false);
  const [realFor, setRealFor] = useState<{ plan: MyAiPlan; mode: StartMode } | null>(null);
  const [realNote, setRealNote] = useState<string | null>(null);
  const setReal = useServerFn(setAiPlanRealBuying);
  const decide = useServerFn(decideAiTrades);
  const requestRetry = useServerFn(retryAiTrades);
  const retry = useMutation({ mutationFn: (checkId: string) => requestRetry({ data: { checkId } }),
    onSuccess: (r) => { setRealNote(r.note); refresh(); } });
  const real = useMutation({
    mutationFn: (v: { id: string; on: boolean; startNow?: boolean }) => setReal({ data: v }),
    onSuccess: (r) => { setRealNote(r.note); refresh(); },
  });
  const answer = useMutation({
    mutationFn: async (v: { checkId: string; choice: "yes" | "no"; code?: string }) => {
      // Above the one-tap limit the site asks for an authenticator code first (audit #3 A6).
      if (v.choice === "yes" && v.code) await proveTwoFactor(v.code);
      return decide({ data: { checkId: v.checkId, choice: v.choice } });
    },
    onSuccess: refresh,
  });
  const tester = q.data?.tester === true;
  const canReal = q.data?.realBuyingAvailable === true;

  const plans = q.data?.plans ?? [];
  const current = plans.filter((p) => p.status !== "ended");
  const ended = plans.filter((p) => p.status === "ended");
  const live = plans.filter((p) => p.status === "locked");

  return (
    <div className="space-y-5">
      <TabTitle
        title="AI strategies"
        desc={canReal
          ? "Your locked plans. Each plan is checked once every 24 hours, at the time of day you started it. Plans with real buying on also trade from your own pocket, after you say yes."
          : "Your locked plans. Each live plan is checked once every 24 hours, at the time of day you started it, and Seeds tells you what it would do."}
        right={<Button asChild size="sm"><Link to="/ai"><Sparkles /> Test a new plan</Link></Button>}
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <Mini label="Live plans" value={tester ? String(live.length) : `${live.length} of ${LOCK_LIMITS.maxActivePlans}`} />
        <Mini label="TSD committed (live)" value={live.reduce((s, p) => s + p.commitTsd, 0).toLocaleString("en-US")} />
        <Mini label="Buying" value={buyingTileText({ available: canReal, livePlans: live.length, realPlans: live.filter((p) => p.execute).length })} />
      </div>

      {q.data && canReal ? (
        <Note tone="info">
          <b>Real buying is open to you.</b> Switch it on per plan. Each day Seeds works out the trades your plan wants and asks you
          first — one tap in Telegram for days up to ${q.data.limits.oneTapLimitUsd}, a Confirm button here (with your authenticator code) for bigger ones. Trades are ordinary TSD swaps from
          your own trading pocket, one at a time{tester ? ", with no Seeds size limit" : ", within your account’s swap limits"}. When a plan goes to cash, the TSD stays in your pocket and isn't set aside;
          if it's gone when the plan buys back in, Seeds tells you to deposit more TSD.
        </Note>
      ) : q.data && !canReal ? (
        <Note tone="info"><b>Plans run on paper for now.</b> Seeds sends the daily check but doesn't buy or sell. Real buying is switched off for your account right now.</Note>
      ) : null}
      {real.error ? <Note tone="error">{(real.error as Error).message}</Note> : null}
      {answer.error ? <Note tone="error">{(answer.error as Error).message}</Note> : null}
      {retry.error ? <Note tone="error">{(retry.error as Error).message}</Note> : null}
      {realNote ? <Note tone="ok">{realNote}</Note> : null}
      {q.data && !q.data.telegramLinked ? (
        <Note tone="warn">Telegram isn't connected, so daily checks only show here. <Link to="/account/alerts" className="font-semibold text-primary underline">Connect Telegram</Link>.</Note>
      ) : null}
      {status.error ? <Note tone="error">{(status.error as Error).message}</Note> : null}

      {q.isPending ? (
        <p className="text-sm text-muted-foreground">Loading your plans…</p>
      ) : q.error ? (
        <Note tone="error">{(q.error as Error).message}</Note>
      ) : !current.length ? (
        <Card>
          <p className="text-sm text-muted-foreground">No live plans. Try a basket or momentum rule on real price history, then lock it in.</p>
          <Button asChild className="mt-3"><Link to="/ai"><Sparkles /> Open Seeds AI</Link></Button>
        </Card>
      ) : (
        current.map((p) => <PlanCard key={p.id} p={p} paper={!(canReal && p.execute)} symbol={symbol} busy={status.isPending || real.isPending || answer.isPending || retry.isPending}
          canReal={canReal}
          onReal={() => { setRealNote(null); if (p.execute) real.mutate({ id: p.id, on: false }); else setRealFor({ plan: p, mode: "turn-on" }); }}
          onBuyNow={(mode) => { setRealNote(null); setRealFor({ plan: p, mode }); }}
          oneTapLimitUsd={q.data?.limits.oneTapLimitUsd ?? 0}
          onAnswer={(checkId, choice, code) => answer.mutate({ checkId, choice, code })}
          onRetry={(checkId) => retry.mutate(checkId)}
          onStatus={(s) => status.mutate({ id: p.id, status: s })}
          onTelegram={() => status.mutate({ id: p.id, telegramDaily: !p.telegramDaily })}
          onEdit={() => setEditing(p)} onEnd={() => setEnding(p)} />)
      )}

      {ended.length ? (
        <div>
          <Button variant="ghost" size="sm" onClick={() => setShowEnded((v) => !v)}>{showEnded ? "Hide" : "Show"} ended plans ({ended.length})</Button>
          {showEnded ? <div className="mt-3 space-y-3">{ended.map((p) => <PlanCard key={p.id} p={p} paper={!p.execute} symbol={symbol} busy />)}</div> : null}
        </div>
      ) : null}

      <RealStartDialog open={realFor} onClose={() => setRealFor(null)}
        onChoose={(startNow) => { if (realFor) real.mutate({ id: realFor.plan.id, on: true, startNow }); setRealFor(null); }} />

      <EditDialog plan={editing} maxCommit={q.data?.limits.maxCommitTsd ?? undefined} onClose={() => setEditing(null)}
        onSave={async (v) => { await edit({ data: v }); await refresh(); setEditing(null); }} />

      <AlertDialog open={Boolean(ending)} onOpenChange={(o) => { if (!o) setEnding(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>End “{ending?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>Daily checks stop for good and the plan can't be restarted. To stop for a while, pause it instead.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (ending) status.mutate({ id: ending.id, status: "ended" }); setEnding(null); }}>End plan</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border bg-surface p-4">
      <p className="font-mono text-[10px] tracking-[0.18em] text-muted-foreground uppercase">{label}</p>
      <p className="num mt-1 font-display text-lg font-bold">{value}</p>
    </div>
  );
}

function rulesOf(p: MyAiPlan, symbol: (id: string) => string): [string, string][] {
  const s = p.settings;
  const out: [string, string][] = [];
  if (s.mode === "momentum") {
    out.push(["Rule", `Hold the strongest ${s.topK} by ${s.lookback}-day return`]);
    out.push(["Trend filter", s.trendMA ? `Skip coins below their ${s.trendMA}-day average` : "Off"]);
    out.push(["Max per coin", `${s.cap}%`]);
  } else {
    const t = basketTargets(s);
    out.push(["Shares", s.coins.map((c) => `${symbol(c)} ${Math.round((t[c] ?? 0) * 1000) / 10}%`).join(" · ")]);
    out.push(["Rebalance band", s.drift ? `Only when a coin is ${s.drift} points off` : "Every check"]);
    out.push(["Trend exit", s.exitMA ? `Move a coin to TSD while it's below its ${s.exitMA}-day average` : "Off"]);
  }
  out.push(["Checks", s.rebalance === "daily" ? "Daily" : s.rebalance === "weekly" ? "Weekly (Mondays)" : "Monthly"]);
  out.push(["Stop-loss", s.stopLoss ? `Sell to TSD after a ${s.stopLoss}% drop from the high` : "Off"]);
  out.push(["TSD reserve", s.reserve ? `${s.reserve}% always in TSD` : "None"]);
  out.push(["Trading cost", `${(s.feeBps / 100).toFixed(2)}%`]);
  return out;
}

type AnswerFn = (checkId: string, choice: "yes" | "no", code?: string) => void;

function PlanCard({ p, paper, symbol, busy, canReal, oneTapLimitUsd, onReal, onBuyNow, onAnswer, onRetry, onStatus, onTelegram, onEdit, onEnd }: {
  p: MyAiPlan; paper: boolean; symbol: (id: string) => string; busy: boolean; oneTapLimitUsd?: number;
  canReal?: boolean; onReal?: () => void; onBuyNow?: (mode: StartMode) => void; onAnswer?: AnswerFn;
  onRetry?: (checkId: string) => void;
  onStatus?: (s: "locked" | "paused") => void; onTelegram?: () => void; onEdit?: () => void; onEnd?: () => void;
}) {
  const [history, setHistory] = useState(false);
  const st = p.status === "locked" && !paper ? STATUS.locked! : p.status === "locked" ? { label: "Paper", cls: "bg-primary/15 text-primary" } : STATUS[p.status] ?? STATUS.ended!;
  const open = p.status !== "ended";
  return (
    <Card
      title={<span className="flex flex-wrap items-center gap-2">{p.name}<span className={`rounded-sm px-2 py-0.5 font-mono text-[10px] uppercase ${st.cls}`}>{st.label}</span></span>}
      desc={`${p.commitTsd.toLocaleString("en-US")} TSD · ${p.settings.mode === "momentum" ? "Follow the strongest" : "Basket"} · ${p.settings.coins.map(symbol).join(", ")} · locked ${p.lockedAt.slice(0, 10)}${p.status === "locked" ? ` · daily check ${checkTime(p)}` : ""}`}
    >
      <p className="mb-3 text-sm text-muted-foreground">{p.competitionQualified ? "Competition qualified · at least 100 TSD committed to this live basket." : "Competition qualification: at least 100 TSD committed to a live basket with real buying on."}</p>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {rulesOf(p, symbol).map(([k, v]) => (
          <div key={k} className="flex gap-2"><dt className="w-32 shrink-0 text-muted-foreground">{k}</dt><dd className="min-w-0">{v}</dd></div>
        ))}
      </dl>
      {p.execute || p.ledger || p.realDay ? <RealSection p={p} symbol={symbol} busy={busy} oneTapLimitUsd={oneTapLimitUsd ?? 0} onAnswer={onAnswer} onRetry={canReal && p.status === "locked" ? onRetry : undefined} onBuyNow={canReal && p.status === "locked" ? onBuyNow : undefined} /> : null}
      <div className="mt-4">
        <p className={fieldLabel}>Latest check{p.lastCheck ? ` · ${p.lastCheck.day}` : ""}</p>
        {p.lastCheck ? (
          <pre className="mt-1 rounded-sm bg-background/60 p-3 font-sans text-sm whitespace-pre-wrap">{plain(p.lastCheck.message)}</pre>
        ) : <p className="mt-1 text-xs text-muted-foreground">The first check runs at the next scheduled time.</p>}
        {p.history.length > 1 ? (
          <>
            <Button variant="ghost" size="sm" className="mt-1" onClick={() => setHistory((v) => !v)}>{history ? "Hide" : "Show"} earlier checks ({p.history.length - 1})</Button>
            {history ? (
              <ul className="mt-2 space-y-2">
                {p.history.slice(1).map((h) => (
                  <li key={h.day} className="rounded-sm border border-border p-3 text-sm">
                    <span className="font-mono text-[11px] text-muted-foreground">{h.day}{h.sentAt ? " · sent to Telegram" : ""}</span>
                    <p className="mt-1 whitespace-pre-wrap">{plain(h.message)}</p>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </div>
      {open && onStatus ? (
        <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => onStatus(p.status === "locked" ? "paused" : "locked")}>
            {p.status === "locked" ? <><Pause /> Pause</> : <><Play /> Resume</>}
          </Button>
          {canReal && onReal && p.status === "locked" ? (
            <Button size="sm" variant={p.execute ? "outline" : "default"} disabled={busy} onClick={onReal}>
              <Zap /> {p.execute ? "Real buying: on (switch off)" : "Turn on real buying"}
            </Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={onEdit}><Pencil /> Edit name & amount</Button>
          <Button asChild size="sm" variant="outline"><Link to="/ai" search={{ plan: p.id, edit: true }}><SlidersHorizontal /> Change rules</Link></Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={onTelegram}>Telegram daily: {p.telegramDaily ? "on" : "off"}</Button>
          <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={onEnd}><Trash2 /> End plan</Button>
        </div>
      ) : null}
    </Card>
  );
}

function EditDialog({ plan, maxCommit, onClose, onSave }: {
  plan: MyAiPlan | null; maxCommit?: number; onClose: () => void;
  onSave: (v: { id: string; name: string; commitTsd: number }) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [commit, setCommit] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [forId, setForId] = useState<string | null>(null);
  if (plan && forId !== plan.id) { setForId(plan.id); setName(plan.name); setCommit(String(plan.commitTsd)); setErr(null); }
  return (
    <Dialog open={Boolean(plan)} onOpenChange={(o) => { if (!o) { setForId(null); onClose(); } }}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-md">
        <DialogHeader>
          <DialogTitle>Edit plan</DialogTitle>
          <DialogDescription>To change coins or rules, use “Change rules” — it opens the plan in the tester so you can see the result first.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault(); if (!plan) return;
          setSaving(true); setErr(null);
          try { await onSave({ id: plan.id, name, commitTsd: Number(commit) }); setForId(null); } catch (x) { setErr(x instanceof Error ? x.message : "Couldn't save."); } finally { setSaving(false); }
        }}>
          <label className="block">
            <span className={fieldLabel}>Plan name</span>
            <input className={`${inputCls} mt-1`} maxLength={LOCK_LIMITS.nameMax} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="block">
            <span className={fieldLabel}>Commit (TSD)</span>
            <input className={`${inputCls} mt-1`} type="number" min={LOCK_LIMITS.minCommitTsd} max={maxCommit} value={commit} onChange={(e) => setCommit(e.target.value)} />
            <span className="mt-1 block text-xs text-muted-foreground">
              {maxCommit != null ? `${LOCK_LIMITS.minCommitTsd}–${maxCommit.toLocaleString("en-US")} TSD.` : `At least ${LOCK_LIMITS.minCommitTsd} TSD. No upper limit on your account.`}
            </span>
          </label>
          {err ? <Note tone="error">{err}</Note> : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => { setForId(null); onClose(); }}>Cancel</Button>
            <Button type="submit" disabled={saving || !name.trim()}>{saving ? "Saving…" : "Save changes"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const MOVE_STATUS: Record<string, string> = {
  queued: "Waiting", starting: "Starting", running: "Swapping", done: "Done", failed: "Didn't go through", skipped: "Skipped", cancelled: "Stopped",
};
const DAY_STATUS: Record<string, string> = {
  waiting: "Waiting for your OK", approved: "Approved — starting", running: "Trading now", done: "Done", partial: "Partly done",
  declined: "You skipped this day", expired: "Not confirmed in time", cancelled: "Stopped — nothing traded",
};
const n8 = (n: number) => Number(n.toFixed(8)).toLocaleString("en-US", { maximumFractionDigits: 8 });
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });

function moveText(m: AiRealDay["moves"][number], symbol: (id: string) => string) {
  const sym = symbol(m.coin);
  if (m.status === "done" && m.amountIn != null && m.amountOut != null) {
    return m.side === "buy" ? `Bought ${n8(m.amountOut)} ${sym} for ${n8(m.amountIn)} TSD` : `Sold ${n8(m.amountIn)} ${sym} for ${n8(m.amountOut)} TSD`;
  }
  return m.side === "buy" ? `Buy ${sym} with ${n8(m.amount)} TSD` : `Sell ${n8(m.amount)} ${sym} (about ${usd(m.usd)})`;
}

/** Real buying: what the plan owns from finished trades, and the newest day's trades (confirm / skip while waiting). */
function RealSection({ p, symbol, busy, oneTapLimitUsd, onAnswer, onBuyNow, onRetry }: { p: MyAiPlan; symbol: (id: string) => string; busy: boolean; oneTapLimitUsd: number; onAnswer?: AnswerFn; onBuyNow?: (mode: StartMode) => void; onRetry?: (checkId: string) => void }) {
  const d = p.realDay;
  const [code, setCode] = useState("");
  // Same line as Telegram: bigger days need the member's authenticator code here.
  const needsCode = (d?.totalUsd ?? 0) > oneTapLimitUsd;
  const held = Object.entries(p.ledger?.units ?? {}).filter(([, u]) => u > 0);
  const waiting = d?.status === "waiting" && (!d.expiresAt || Date.parse(d.expiresAt) > Date.now());
  const dayOpen = d && ["waiting", "approved", "running"].includes(d.status) && !(d.status === "waiting" && !waiting);
  const offerBuyNow = Boolean(onBuyNow && p.execute && p.canBuyNow && !dayOpen);
  // A waiting day that sells coins the plan now wants 0% of: the rule is moving them to TSD.
  const sellToTsd = Boolean(waiting && p.canBuyNow && d?.moves.some((m) => m.side === "sell" && m.status === "queued"));
  return (
    <div className="mt-4 rounded-md border border-primary/40 bg-primary/5 p-3">
      <p className={fieldLabel}>Real trades{d ? ` · ${d.day} · ${DAY_STATUS[d.status] ?? d.status}` : ""}</p>
      {p.ledger ? (
        <p className="mt-1 text-sm">
          This plan owns <b className="num">{n8(p.ledger.tsd)} TSD</b>
          {held.map(([c, u]) => <span key={c}> · <b className="num">{n8(u)} {symbol(c)}</b></span>)}
          <span className="text-muted-foreground"> (from finished trades)</span>
        </p>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">{p.execute ? "Nothing bought yet." : "Real buying is off for this plan."}</p>
      )}
      {p.positions && p.positions.positions.length ? <PositionBox s={p.positions} symbol={symbol} /> : null}
      {d?.moves.length ? (
        <ul className="mt-2 space-y-1 text-sm">
          {d.moves.map((m) => (
            <li key={m.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span>{moveText(m, symbol)}</span>
              <span className={`font-mono text-[11px] uppercase ${m.status === "failed" ? "text-destructive" : m.status === "done" ? "text-primary" : "text-muted-foreground"}`}>{MOVE_STATUS[m.status] ?? m.status}</span>
              {m.error && m.status !== "done" ? <span className="basis-full text-xs text-muted-foreground">{m.error}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {p.execute && d?.canRetry && onRetry ? (
        <Button className="mt-3" size="sm" variant="outline" disabled={busy} onClick={() => onRetry(d.checkId)}><RotateCcw /> Request retry</Button>
      ) : null}
      {p.execute && p.waitingInTsd && !dayOpen ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-sm border border-warn/50 bg-warn/10 p-2.5 text-sm">
          <span className="flex items-center gap-1.5"><AlertTriangle className="size-4 shrink-0" /> You're in TSD, and the rule says stay in TSD for now.</span>
          {offerBuyNow ? <Button size="sm" variant="outline" disabled={busy} onClick={() => onBuyNow?.("buy-now")}>Override: buy now</Button> : null}
        </div>
      ) : null}
      {sellToTsd ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-sm border border-warn/50 bg-warn/10 p-2.5 text-sm">
          <span className="flex items-center gap-1.5"><AlertTriangle className="size-4 shrink-0" /> The rule says move to TSD today. Follow it, or override and keep holding?</span>
          {onBuyNow ? <Button size="sm" variant="outline" disabled={busy} onClick={() => onBuyNow("keep")}>Override: keep holding</Button> : null}
        </div>
      ) : null}
      {waiting && onAnswer ? (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          {needsCode ? (
            <div className="w-full sm:w-auto">
              <CodeField id={`ai-confirm-code-${d!.checkId}`} value={code} onChange={setCode} />
              <p className="mt-1 text-xs text-muted-foreground">Above your one-tap limit of {usd(oneTapLimitUsd)}, so it needs your authenticator code.</p>
            </div>
          ) : null}
          <Button size="sm" disabled={busy || (needsCode && code.replace(/\D/g, "").length !== 6)} onClick={() => onAnswer(d!.checkId, "yes", needsCode ? code : undefined)}><Check /> {sellToTsd ? "Follow the rule: " : ""}Confirm {d!.totalUsd != null ? `about ${usd(d!.totalUsd)}` : "trades"}</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => onAnswer(d!.checkId, "no")}><X /> Skip today</Button>
          {d!.expiresAt ? <span className="text-xs text-muted-foreground">Ends {new Date(d!.expiresAt).toLocaleString()}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

/** This plan's daily check time in the member's own time zone (every 24 h from when it was started). */
function checkTime(p: Pick<MyAiPlan, "lockedAt">) {
  return new Date(p.lockedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n >= 100 ? 0 : 2 });

/** Why the plan is in TSD, one line per coin. */
function waitLines(pv: RealStartPreview): string[] {
  if (pv.mode !== "basket") return ["No coin passes your plan's rules today, so it's keeping everything in TSD."];
  return pv.coins.map((c) => c.reason === "below-average" && c.price != null && c.average != null
    ? `${c.symbol} is below its ${c.days}-day average (${money(c.price)} vs ${money(c.average)}), so the plan keeps that money in TSD until ${c.symbol} closes back above it.`
    : `${c.symbol} is being held in TSD after a stop-loss, until it closes back above its average.`);
}

type StartMode = "turn-on" | "buy-now" | "keep";

/**
 * Turning real buying on, or overriding the rule ("buy now" on a stay-in-TSD day, "keep
 * holding" on a sell-to-TSD day): shows what the rule says today first. When the rule
 * says TSD the owner picks: override (the clock restarts today) or follow the rule.
 */
function RealStartDialog({ open, onClose, onChoose }: {
  open: { plan: MyAiPlan; mode: StartMode } | null; onClose: () => void; onChoose: (startNow: boolean) => void;
}) {
  const preview = useServerFn(getRealStartPreview);
  const plan = open?.plan ?? null;
  const mode = open?.mode ?? "turn-on";
  const pv = useQuery({ queryKey: ["ai-real-preview", plan?.id], queryFn: () => preview({ data: { id: plan!.id } }), enabled: Boolean(plan), staleTime: 0 });
  const p = pv.data;
  const coinList = p?.coins.map((c) => c.symbol).join(" and ") || "the coins";
  const first = p?.coins[0];
  const forward = first?.reason === "below-average"
    ? ` ${first.symbol} goes back to TSD only if it climbs above its ${first.days}-day average and then falls under it again.`
    : " each coin goes back to TSD only on a fresh signal after today.";
  const stop = plan?.settings.stopLoss ? ` The ${plan.settings.stopLoss}% stop-loss counts from the highest price after today.` : "";
  const title = mode === "keep" ? `Keep holding with “${plan?.name}”?` : mode === "buy-now" ? `Buy now with “${plan?.name}”?` : `Buy for real with “${plan?.name}”?`;
  return (
    <AlertDialog open={Boolean(open)} onOpenChange={(o) => { if (!o) onClose(); }}>
      <AlertDialogContent className="max-h-[90vh] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3">
              {pv.isPending ? <p>Checking what your plan says today…</p> : pv.error ? <Note tone="error">{(pv.error as Error).message}</Note> : p?.waiting ? (
                <div className="space-y-2 rounded-md border border-warn/50 bg-warn/10 p-3 text-foreground">
                  <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-4 shrink-0" /> {mode === "keep" ? "The rule says move to TSD today" : "The rule says don't buy now"}</p>
                  {waitLines(p).map((l) => <p key={l}>{l}</p>)}
                  <p>Override?</p>
                </div>
              ) : null}
              {mode === "turn-on" ? (
                <p>Seeds will use up to {plan?.commitTsd.toLocaleString("en-US")} TSD from your trading pocket to follow this plan: buying and selling its coins through TSD Bridge and THORChain or Maya, into your own pocket.</p>
              ) : null}
              {p?.waiting && p.canBuyNow ? (
                <div className="space-y-1.5 text-sm">
                  {mode === "keep" ? (
                    <p><b className="text-foreground">Override: keep holding:</b> today's sell is withdrawn and your {coinList} stays. The clock restarts today, and your rules look forward from here:{forward}{stop}</p>
                  ) : (
                    <p><b className="text-foreground">Override: buy now:</b> Seeds lines up about {p.buyNowTsd.toLocaleString("en-US")} TSD of {coinList} for you to confirm. The clock starts today, and your rules look forward from your buy:{forward}{stop}</p>
                  )}
                  {mode === "turn-on" ? <p><b className="text-foreground">Follow the rule:</b> real buying turns on, and the first buy comes with the first daily check ({plan ? checkTime(plan) : "its usual time"}, every day) after {first?.reason === "below-average" ? `${coinList} closes above its average` : "the plan's signal"}.</p> : null}
                  {mode === "keep" ? <p><b className="text-foreground">Follow the rule:</b> close this and press Confirm to sell to TSD.</p> : null}
                </div>
              ) : null}
              <p>Nothing moves until you confirm each day's trades. Prices move, swap fees apply, and blockchain sends can't be undone. You can switch real buying off at any time; a trade already started finishes.</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:flex-wrap">
          <AlertDialogCancel>{mode === "turn-on" ? "Not now" : "Back"}</AlertDialogCancel>
          {mode !== "turn-on" ? (
            <AlertDialogAction disabled={!p?.canBuyNow} onClick={() => onChoose(true)}>{mode === "keep" ? "Override: keep holding" : "Override: buy now"}</AlertDialogAction>
          ) : p?.waiting ? (
            <>
              <AlertDialogAction className="bg-secondary text-secondary-foreground hover:bg-secondary/80" disabled={pv.isPending} onClick={() => onChoose(false)}>Follow the rule</AlertDialogAction>
              {p.canBuyNow ? <AlertDialogAction onClick={() => onChoose(true)}>Override: buy now</AlertDialogAction> : null}
            </>
          ) : (
            <AlertDialogAction disabled={pv.isPending} onClick={() => onChoose(false)}>Turn on real buying</AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const usd2 = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${usd2(Math.abs(n))}`;
const tone = (n: number | null) => (n == null ? "text-muted-foreground" : n >= 0 ? "text-primary" : "text-destructive");

/** QA-0008 position tracker: what this plan's Seeds buys are worth now and how far up or down. */
function PositionBox({ s, symbol }: { s: import("@/lib/ai/positions").PositionSummary; symbol: (id: string) => string }) {
  return (
    <div className="mt-3 rounded-md border border-border bg-card p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className={fieldLabel}>Position</p>
        <p className="text-sm">
          Worth <b className="num">{s.value == null ? "—" : `${usd2(s.value)} TSD`}</b>
          {" · "}
          <b className={`num ${tone(s.total)}`}>{s.total == null ? "price not available" : `${signed(s.total)} TSD${s.totalPct != null ? ` (${signed(s.totalPct)}%)` : ""}`}</b>
        </p>
      </div>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="text-muted-foreground"><tr className="text-left"><th className="py-1 pr-3 font-normal">Coin</th><th className="pr-3 font-normal">Held</th><th className="pr-3 font-normal">Avg cost</th><th className="pr-3 font-normal">Paid</th><th className="pr-3 font-normal">Worth</th><th className="font-normal">Up / down</th></tr></thead>
          <tbody className="num">
            {s.positions.map((x) => (
              <tr key={x.coin} className="border-t border-border">
                <td className="py-1 pr-3 font-semibold">{symbol(x.coin)}</td>
                <td className="pr-3">{n8(x.units)}</td>
                <td className="pr-3">{x.avgCost == null ? "—" : usd2(x.avgCost)}</td>
                <td className="pr-3">{usd2(x.cost)}</td>
                <td className="pr-3">{x.value == null ? "—" : usd2(x.value)}</td>
                <td className={tone(x.unrealized)}>{x.unrealized == null ? "—" : `${signed(x.unrealized)}${x.unrealizedPct != null ? ` (${signed(x.unrealizedPct)}%)` : ""}`}{x.realized ? <span className="text-muted-foreground"> · sold {signed(x.realized)}</span> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">In TSD, from this plan's own Seeds buys and sells only, valued at Seeds' latest price (updated every 5 minutes; daily close if none). The plan's buy/sell decisions still use daily closes. Coins sent in from outside don't count.</p>
    </div>
  );
}
