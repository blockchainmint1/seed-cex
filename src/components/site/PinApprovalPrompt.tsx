import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { KeyRound } from "lucide-react";
import { toast } from "sonner";
import { useSession } from "@/hooks/use-session";
import { decideMyPinRequest, getMyApprovalSetup, getMyPinRequests } from "@/lib/approval-pin/pin.functions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const fmt = (n: number) => Number(n).toLocaleString("en-US", { maximumFractionDigits: 8 });

/** Shows the member's own requests waiting for their Seeds PIN, on any page, while signed in. */
export function PinApprovalPrompt() {
  const { user } = useSession();
  const loadSetup = useServerFn(getMyApprovalSetup);
  const setup = useQuery({ queryKey: ["my-approval-setup", user?.id], queryFn: () => loadSetup(), enabled: Boolean(user), staleTime: 60_000 });
  const usesPin = setup.data?.method === "pin" || setup.data?.method === "both";
  const load = useServerFn(getMyPinRequests);
  const reqs = useQuery({ queryKey: ["my-pin-requests", user?.id], queryFn: () => load(), enabled: Boolean(user) && usesPin, refetchInterval: 3000 });
  const decide = useServerFn(decideMyPinRequest);
  const qc = useQueryClient();
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  // A message belongs to one request only, so it can never appear on the next one.
  const [note, setNote] = useState<{ id: string; text: string } | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const r = (reqs.data ?? []).find((x) => x.id !== dismissed);
  if (!r) return null;
  const msg = note?.id === r.id ? note.text : null;
  const setMsg = (text: string | null) => setNote(text ? { id: r.id, text } : null);

  async function go(choice: "yes" | "no", e?: FormEvent) {
    e?.preventDefault();
    if (!r) return;
    setBusy(true); setMsg(null);
    try {
      const out = await decide({ data: { approvalId: r.id, choice, pin: choice === "yes" ? pin : "" } });
      if (out.outcome === "wrong_pin") setMsg("That PIN isn't right. After 5 wrong tries it locks for an hour.");
      else if (out.outcome === "locked") setMsg("Your PIN is locked for up to an hour after 5 wrong tries. Nothing was sent.");
      else if (out.outcome === "waiting_tap") { setMsg(null); toast.success("PIN accepted. Now tap Approve in Telegram to finish."); }
      else setMsg(null);
      if (out.outcome === "waiting_tap") setDismissed(r.id);
      await qc.invalidateQueries({ queryKey: ["my-pin-requests"] });
    } catch (x) {
      setMsg(x instanceof Error ? x.message : "Something went wrong. Nothing was sent.");
    } finally { setPin(""); setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) setDismissed(r.id); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><KeyRound className="h-4 w-4 text-primary" /> Approve with your Seeds PIN</DialogTitle>
          <DialogDescription>{r.what}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 text-sm">
          <p>Up to <b>{fmt(r.amount)} {r.asset}</b> from your trading pocket.</p>
          {r.to ? <p className="break-all text-muted-foreground">To: <span className="font-mono text-xs">{r.to}</span></p> : null}
          {r.warning ? <p className="font-semibold text-warn">⚠ {r.warning}</p> : null}
          {r.needsTap ? <p className="text-muted-foreground">{r.tapped ? "Telegram tap received. Enter your PIN to finish." : "You'll also need to tap Approve in Telegram."}</p> : null}
          <p className="text-xs text-muted-foreground">Ends at {new Date(r.expiresAt).toLocaleTimeString()}. If you didn't start this, tap Decline.</p>
        </div>
        <form onSubmit={(e) => go("yes", e)} className="space-y-3" autoComplete="off" data-qa-mask>
          <input type="password" inputMode="numeric" autoComplete="one-time-code" aria-label="Seeds PIN" maxLength={6} value={pin} disabled={busy}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-center text-lg tracking-[0.5em]" />
          {msg ? <p role="alert" className="text-sm text-warn">{msg}</p> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => go("no")}>Decline</Button>
            <Button type="submit" disabled={busy || pin.length !== 6}>{busy ? "Checking…" : "Approve"}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
