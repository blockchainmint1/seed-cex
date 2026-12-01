import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, ShieldCheck } from "lucide-react";
import { useSession } from "@/hooks/use-session";
import { getMyApprovalSetup, saveMyApprovalMethod } from "@/lib/approval-pin/pin.functions";
import { PIN_DIGITS, methodChangeNeedsPin, type TradeApprovalMethod } from "@/lib/approval-pin/rules";
import { fieldLabel, inputCls } from "./ui";
import { StepUp, type StepUpProof } from "./StepUp";
import { Card, Note } from "./ui";
import { Button } from "@/components/ui/button";

const CHOICES: Array<{ id: TradeApprovalMethod; label: string; desc: string }> = [
  { id: "pin", label: "Seeds PIN", desc: "Type your 6-digit Seeds PIN on Seeds for each trade or swap. No Telegram needed, but if someone takes over your browser, nothing on a second device stops them." },
  { id: "telegram", label: "Telegram tap", desc: "Tap Approve in Telegram for each trade or swap." },
  { id: "both", label: "Both (recommended)", desc: "Tap Approve in Telegram and type your Seeds PIN. The PIN stops someone holding your phone; the tap stops someone inside your browser." },
];

export function useMyApprovalSetup() {
  const { user } = useSession();
  const load = useServerFn(getMyApprovalSetup);
  return useQuery({ queryKey: ["my-approval-setup", user?.id], queryFn: () => load(), enabled: Boolean(user), staleTime: 0 });
}

export function TradeApprovalCard({ returnTo = "/account/security" }: { returnTo?: string }) {
  const q = useMyApprovalSetup();
  const qc = useQueryClient();
  const save = useServerFn(saveMyApprovalMethod);
  const [pick, setPick] = useState<TradeApprovalMethod | null>(null);
  const [check, setCheck] = useState<{ ready: boolean; proof: StepUpProof; intent: string | null }>({ ready: false, proof: null, intent: null });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [curPin, setCurPin] = useState("");
  const d = q.data;
  const current = d?.chosen ?? "telegram";
  const changing = pick != null && pick !== current;
  const needsPin = changing && d != null && methodChangeNeedsPin({ pinSet: d.pinSet, from: current, to: pick });

  async function submit() {
    if (!pick || !check.ready || !check.intent) return;
    setBusy(true); setErr(null);
    try {
      const r = await save({ data: { method: pick, proof: check.proof, intent: check.intent, currentPin: needsPin ? curPin : null } });
      qc.setQueryData(["my-approval-setup"], r);
      await qc.invalidateQueries({ queryKey: ["my-approval-setup"] });
      setPick(null);
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Couldn't save your choice. Try again.");
    } finally {
      setCheck({ ready: false, proof: null, intent: null });
      try { window.sessionStorage.removeItem("seeds-stepup-intent:approval_pin"); } catch { /* private mode */ }
      qc.removeQueries({ queryKey: ["step-up", "approval_pin"] });
      setEpoch((v) => v + 1);
      setCurPin("");
      setBusy(false);
    }
  }

  return (
    <Card title={<span className="inline-flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-primary" /> How you approve trades</span>}>
      {q.isPending ? <p className="text-sm text-muted-foreground">Checking…</p> : q.isError || !d ? (
        <Note tone="error">Couldn't load your choice. <Button variant="ghost" size="sm" onClick={() => q.refetch()}>Try again</Button></Note>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">Everyone needs an email code and a two-factor code to withdraw. Withdrawals always need a Telegram tap too. Choose what approves each trade and swap:</p>
          {!d.tester ? <Note tone="warn">PIN approvals are open to beta testers only until the security review is done. Until then, trades use your Telegram tap.</Note> : null}
          <div role="radiogroup" aria-label="How you approve trades" className="grid gap-2 sm:grid-cols-3">
            {CHOICES.map((c) => {
              const on = (pick ?? current) === c.id;
              return (
                <button key={c.id} type="button" role="radio" aria-checked={on} disabled={busy}
                  onClick={() => { setPick(c.id); setErr(null); }}
                  className={`rounded-md border p-3 text-left transition-colors ${on ? "border-primary bg-primary/5" : "border-border hover:bg-surface"}`}>
                  <span className="flex items-center gap-2 text-sm font-semibold">{c.label}{current === c.id ? <CheckCircle2 className="h-4 w-4 text-primary" aria-label="Current" /> : null}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">{c.desc}</span>
                </button>
              );
            })}
          </div>
          {d.chosen !== d.method ? <Note tone="warn">Trades use your Telegram tap until {!d.tester ? "PIN approvals open to everyone" : "you set your Seeds PIN"}.</Note> : null}
          {d.lockedUntil ? <Note tone="error">Your Seeds PIN is locked until {new Date(d.lockedUntil).toLocaleTimeString()} after 5 wrong tries.</Note> : null}
          {changing ? (
            <div className="space-y-3">
              <StepUp key={epoch} purpose="approval_pin" returnTo={returnTo} onChange={(ready, proof, intent) => setCheck({ ready, proof, intent })} />
              {needsPin ? (
                <label className="block max-w-xs" data-qa-mask>
                  <span className={fieldLabel}>Current Seeds PIN</span>
                  <input type="password" inputMode="numeric" autoComplete="off" className={`${inputCls} mt-1`} aria-label="Current Seeds PIN" value={curPin} maxLength={PIN_DIGITS} disabled={busy} onChange={(e) => setCurPin(e.target.value.replace(/\D/g, ""))} />
                  <span className="mt-1 block text-xs text-muted-foreground">Needed to switch away from your PIN. Forgot it? Reset it in the Seeds PIN card first.</span>
                </label>
              ) : null}
              {err ? <Note tone="error">{err}</Note> : null}
              <div className="flex flex-wrap gap-2">
                <Button onClick={submit} disabled={busy || !check.ready || !check.intent || (needsPin && curPin.length !== PIN_DIGITS)}>{busy ? "Saving…" : "Save choice"}</Button>
                <Button variant="ghost" disabled={busy} onClick={() => { setPick(null); setErr(null); }}>Cancel</Button>
              </div>
            </div>
          ) : err ? <Note tone="error">{err}</Note> : null}
        </div>
      )}
    </Card>
  );
}
