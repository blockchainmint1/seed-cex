import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { CheckCircle2, KeyRound } from "lucide-react";
import { useSession } from "@/hooks/use-session";
import { cancelMyPinReset, getMyApprovalPin, saveMyApprovalPin } from "@/lib/approval-pin/pin.functions";
import { PIN_DIGITS, pinProblem } from "@/lib/approval-pin/rules";
import { StepUp, type StepUpProof } from "./StepUp";
import { Card, Note, fieldLabel, inputCls } from "./ui";
import { Button } from "@/components/ui/button";

export function useMyApprovalPin() {
  const { user } = useSession();
  const load = useServerFn(getMyApprovalPin);
  return useQuery({ queryKey: ["my-approval-pin", user?.id], queryFn: () => load(), enabled: Boolean(user), staleTime: 0 });
}

export function ApprovalPinCard({ returnTo = "/welcome?step=alerts" }: { returnTo?: string } = {}) {
  const { user } = useSession();
  const q = useMyApprovalPin();
  const qc = useQueryClient();
  const save = useServerFn(saveMyApprovalPin);
  const [editing, setEditing] = useState(false);
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [oldPin, setOldPin] = useState("");
  const [forgot, setForgot] = useState(false);
  const cancelHold = useServerFn(cancelMyPinReset);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [formEpoch, setFormEpoch] = useState(0);
  const [check, setCheck] = useState<{ ready: boolean; proof: StepUpProof; intent: string | null }>({ ready: false, proof: null, intent: null });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const problem = pinProblem(pin);
    if (problem || pin !== confirm) { setErr(problem ?? "Those PINs don't match."); return; }
    if (!check.ready || !q.data || !check.intent) return;
    const replacing = q.data.configured;
    if (replacing && !forgot && oldPin.length !== PIN_DIGITS) { setErr("Enter your current PIN, or tick \"I forgot my PIN\"."); return; }
    setBusy(true); setErr(null);
    try {
      const r = await save({ data: { pin, revision: q.data.revision, proof: check.proof, intent: check.intent, currentPin: replacing && !forgot ? oldPin : null, forgot: replacing && forgot } });
      // Neither PIN nor any proof is persisted in browser storage.
      setPin(""); setConfirm(""); setEditing(false); setCheck({ ready: false, proof: null, intent: null });
      try { window.sessionStorage.removeItem("seeds-stepup-intent:approval_pin"); } catch { /* private mode */ }
      qc.setQueryData(["my-approval-pin", user?.id], r);
      await qc.invalidateQueries({ queryKey: ["my-approval-pin"] });
      qc.removeQueries({ queryKey: ["step-up", "approval_pin"] });
    } catch (x) {
      setErr(x instanceof Error ? x.message : "Couldn't save your PIN. Try again.");
      // A protected proof may have been consumed even when a write failed.
      setCheck({ ready: false, proof: null, intent: null });
      try { window.sessionStorage.removeItem("seeds-stepup-intent:approval_pin"); } catch { /* private mode */ }
      qc.removeQueries({ queryKey: ["step-up", "approval_pin"] });
      setFormEpoch((v) => v + 1);
    } finally { setPin(""); setConfirm(""); setOldPin(""); setForgot(false); setBusy(false); }
  }

  return (
    <Card title={<span className="inline-flex items-center gap-2"><KeyRound className="h-4 w-4 text-primary" /> Seeds PIN</span>}>
      {q.isPending ? <p className="text-sm text-muted-foreground">Checking your PIN…</p> : q.isError ? (
        <Note tone="error">Couldn't check your PIN. <Button variant="ghost" size="sm" onClick={() => q.refetch()}>Try again</Button></Note>
      ) : q.data ? (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">A separate 6-digit PIN only for approving trades on Seeds. You can set or change it only within 15 minutes of linking your wallet. To change it you need your current PIN. If you forget it, link your wallet again and pick a new one: it starts after 24 hours, and we email and Telegram you a link to cancel it. Your pocket and coins stay the same. Five wrong tries lock it for an hour.</p>
          {q.data.heldUntil ? (
            <Note tone="warn">A PIN reset is waiting and starts {new Date(q.data.heldUntil).toLocaleString()}. Your current PIN works until then.{" "}
              <Button variant="outline" size="sm" onClick={async () => { const r = await cancelHold(); qc.setQueryData(["my-approval-pin", user?.id], r); }}>Cancel the reset</Button>
            </Note>
          ) : null}
          {q.data.configured && !editing ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-2 text-sm text-primary"><CheckCircle2 className="h-4 w-4" /> PIN saved</span>
              <Button variant="outline" size="sm" onClick={() => { setEditing(true); setErr(null); }}>Change PIN</Button>
            </div>
          ) : !q.data.linkFresh ? (
            <div className="space-y-3">
              <Note tone="warn">To {q.data.configured ? "change" : "set"} your PIN, link your wallet again first. Then come back here within 15 minutes.</Note>
              <div className="flex flex-wrap gap-2">
                <Button asChild variant="outline" size="sm"><Link to="/account/security" hash="wallet-link">Link my wallet again</Link></Button>
                {editing ? <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>Cancel</Button> : null}
              </div>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4" autoComplete="off">
              <StepUp key={formEpoch} purpose="approval_pin" returnTo={returnTo} onChange={(ready, proof, intent) => setCheck({ ready, proof, intent })} />
              {q.data.configured ? (
                <div className="max-w-lg space-y-2" data-qa-mask>
                  {!forgot ? (
                    <label className="block">
                      <span className={fieldLabel}>Current PIN</span>
                      <input type="password" inputMode="numeric" autoComplete="off" className={`${inputCls} mt-1`} aria-label="Current PIN" value={oldPin} maxLength={PIN_DIGITS} disabled={busy} onChange={(e) => setOldPin(e.target.value.replace(/\D/g, ""))} />
                    </label>
                  ) : <Note tone="warn">Your new PIN will start after 24 hours. We'll email and Telegram you a link to cancel it in case this wasn't you.</Note>}
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={forgot} disabled={busy} onChange={(e) => setForgot(e.target.checked)} /> I forgot my PIN</label>
                </div>
              ) : null}
              <div className="grid max-w-lg gap-4 sm:grid-cols-2" data-qa-mask>
                <label className="block">
                  <span className={fieldLabel}>New PIN</span>
                  <input type="password" inputMode="numeric" autoComplete="new-password" className={`${inputCls} mt-1`} aria-label="New PIN" value={pin} maxLength={PIN_DIGITS} pattern="[0-9]{6}" required disabled={busy} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
                </label>
                <label className="block">
                  <span className={fieldLabel}>Confirm PIN</span>
                  <input type="password" inputMode="numeric" autoComplete="new-password" className={`${inputCls} mt-1`} aria-label="Confirm PIN" value={confirm} maxLength={PIN_DIGITS} pattern="[0-9]{6}" required disabled={busy} onChange={(e) => setConfirm(e.target.value.replace(/\D/g, ""))} />
                </label>
              </div>
              <p className="text-xs text-muted-foreground">Six digits, without repeating patterns or consecutive digits. Keep it different from your sign-in password and device PIN.</p>
              {err ? <Note tone="error">{err}</Note> : null}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={busy || !check.ready || !check.intent || pin.length !== PIN_DIGITS || confirm.length !== PIN_DIGITS}><KeyRound /> {busy ? "Saving…" : q.data.configured && forgot ? "Start 24-hour reset" : "Save PIN"}</Button>
                {editing ? <Button variant="ghost" type="button" disabled={busy} onClick={() => { setPin(""); setConfirm(""); setEditing(false); setErr(null); }}>Cancel</Button> : null}
              </div>
            </form>
          )}
        </div>
      ) : null}
    </Card>
  );
}