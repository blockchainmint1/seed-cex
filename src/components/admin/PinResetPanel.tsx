import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { KeyRound } from "lucide-react";
import { toast } from "sonner";
import { getPinResetStatus, resetAllSeedsPins } from "@/lib/approval-pin/team-reset.functions";
import { PIN_RESET_CONFIRM_WORDS, PIN_RESET_DEFAULT_REASON, PIN_RESET_REASON_MAX, noticeCountsText, pinResetProblem } from "@/lib/approval-pin/team-reset";
import { Note, fieldLabel, inputCls } from "@/components/account/ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const day = (iso: string) => new Date(iso).toLocaleString("en-US", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" }) + " UTC";

/**
 * Admin → Communication → Email: the two steps of the Seeds PIN reset. Step 1 wipes the stored
 * PINs as one logged reset; step 2 loads the notice for that reset into the form, where it is
 * previewed, sent and kept under Sent emails. The notice can only reach members that reset wiped.
 */
export function PinResetPanel({ onUseDraft, canSend }: { onUseDraft: (audience: string) => void; canSend: (audience: string) => boolean }) {
  const qc = useQueryClient();
  const load = useServerFn(getPinResetStatus);
  const reset = useServerFn(resetAllSeedsPins);
  const q = useQuery({ queryKey: ["admin-pin-reset"], queryFn: () => load(), retry: false });
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [reason, setReason] = useState(PIN_RESET_DEFAULT_REASON);
  const [busy, setBusy] = useState(false);
  const problem = pinResetProblem({ confirm, reason });
  if (q.isPending) return null;
  if (q.error || !q.data) return <Note tone="warn">The Seeds PIN reset status couldn't be loaded. Don't send a PIN notice until it loads.</Note>;
  const { withPin, resets } = q.data;
  if (!withPin && !resets.length) return null;

  async function run() {
    setBusy(true);
    try {
      const r = await reset({ data: { confirm, reason } });
      toast.success(`${r.wiped} ${r.wiped === 1 ? "PIN was" : "PINs were"} reset. No email was sent.`);
      setOpen(false); setConfirm("");
      await Promise.all([qc.invalidateQueries({ queryKey: ["admin-pin-reset"] }), qc.invalidateQueries({ queryKey: ["admin-email"] })]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't reset the PINs.");
    } finally { setBusy(false); }
  }

  return (
    <div className="mb-5 rounded-sm border border-border bg-surface p-4">
      <p className="flex items-center gap-2 text-sm font-semibold"><KeyRound className="h-4 w-4 text-primary" /> Seeds PIN reset</p>
      <p className="mt-1 text-sm text-muted-foreground">
        {withPin} {withPin === 1 ? "member has" : "members have"} a stored PIN now. Until a member sets a new PIN after a reset, their sends ask for the Telegram tap instead.
      </p>
      <div className="mt-3">
        <Button type="button" variant="outline" size="sm" disabled={!withPin} onClick={() => setOpen(true)}>1 · Reset {withPin} stored {withPin === 1 ? "PIN" : "PINs"}</Button>
      </div>
      {resets.map((r) => {
        const c = noticeCountsText(r);
        return (
          <div key={r.batchId} className="mt-4 border-t border-border pt-3 text-sm">
            <p className="font-medium">Reset of {day(r.resetAt)}</p>
            <ul className="mt-1 space-y-0.5 text-muted-foreground">
              <li>{c.affected}</li>
              <li>{c.toSend}</li>
              {c.left.map((line) => <li key={line}>{line}</li>)}
              <li>{c.delivery}</li>
            </ul>
            {r.recipients.length ? (
              <details className="mt-2">
                <summary className="cursor-pointer text-xs text-muted-foreground">Show who a send now would reach</summary>
                <ul className="mt-1 max-h-48 overflow-y-auto text-xs text-muted-foreground">
                  {r.recipients.map((p) => <li key={p.email} className="break-all">{p.name ? `${p.name} · ` : ""}{p.email}</li>)}
                </ul>
              </details>
            ) : null}
            <div className="mt-2">
              <Button type="button" variant="outline" size="sm" disabled={!r.toSend || !canSend(r.audience)} onClick={() => onUseDraft(r.audience)}>2 · Load the notice for this reset</Button>
            </div>
          </div>
        );
      })}
      <Dialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset {withPin} stored {withPin === 1 ? "PIN" : "PINs"}?</DialogTitle>
            <DialogDescription>
              Every stored Seeds PIN is wiped and can't be brought back. Each member's wipe is logged with your name and the reason. Approval choices don't change:
              until a member sets a new PIN, their sends ask for the Telegram tap, and a member with no Telegram can't approve until the new PIN is set. This sends no email.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <label className="block">
              <span className={fieldLabel}>Reason (kept in the log)</span>
              <input className={`${inputCls} mt-1`} maxLength={PIN_RESET_REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
            <label className="block">
              <span className={fieldLabel}>Type {PIN_RESET_CONFIRM_WORDS} to confirm</span>
              <input className={`${inputCls} mt-1`} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
            </label>
            {problem && confirm ? <Note tone="warn">{problem}</Note> : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="button" variant="destructive" size="sm" disabled={busy || Boolean(problem)} onClick={() => void run()}>{busy ? "Resetting…" : "Reset the PINs"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
