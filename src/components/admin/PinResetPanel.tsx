import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { KeyRound } from "lucide-react";
import { toast } from "sonner";
import { getPinResetStatus, resetAllSeedsPins } from "@/lib/approval-pin/team-reset.functions";
import { PIN_RESET_CONFIRM_WORDS, PIN_RESET_DEFAULT_REASON, PIN_RESET_REASON_MAX, pinResetProblem } from "@/lib/approval-pin/team-reset";
import { Note, fieldLabel, inputCls } from "@/components/account/ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/**
 * Admin → Communication → Email: the two steps of the Seeds PIN reset. Step 1 wipes the stored
 * PINs (logged per member); step 2 loads the saved notice into the form, where it is previewed,
 * sent and kept under Sent emails like any other send.
 */
export function PinResetPanel({ onUseDraft, canSend }: { onUseDraft: () => void; canSend: boolean }) {
  const qc = useQueryClient();
  const load = useServerFn(getPinResetStatus);
  const reset = useServerFn(resetAllSeedsPins);
  const q = useQuery({ queryKey: ["admin-pin-reset"], queryFn: () => load(), retry: false });
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [reason, setReason] = useState(PIN_RESET_DEFAULT_REASON);
  const [busy, setBusy] = useState(false);
  const problem = pinResetProblem({ confirm, reason });
  if (q.isPending || q.error || !q.data || (!q.data.withPin && !q.data.wiped)) return null;
  const { withPin, wiped } = q.data;

  async function run() {
    setBusy(true);
    try {
      const r = await reset({ data: { confirm, reason } });
      toast.success(`${r.wiped} ${r.wiped === 1 ? "PIN was" : "PINs were"} reset.`);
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
        {withPin} {withPin === 1 ? "member has" : "members have"} a stored PIN now. {wiped} {wiped === 1 ? "PIN has" : "PINs have"} been reset by the team.
        {" "}Until a member sets a new PIN, their sends ask for the Telegram tap instead.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={!withPin} onClick={() => setOpen(true)}>1 · Reset {withPin} stored {withPin === 1 ? "PIN" : "PINs"}</Button>
        <Button type="button" variant="outline" size="sm" disabled={!canSend} onClick={onUseDraft}>2 · Load the reset notice</Button>
      </div>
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
