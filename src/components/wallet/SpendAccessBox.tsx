import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Hourglass } from "lucide-react";
import { Button } from "@/components/ui/button";
import { setMySpendExpiry } from "@/lib/hme-link.functions";
import { SPEND_EXPIRY_CHOICES, spendStage, timeLeft } from "@/lib/spend-expiry";

const LABEL: Record<number, string> = { 0: "Never", 7: "7 days", 30: "30 days", 90: "90 days" };
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

/** Account → Security: the member's own optional end date for Seeds' spending access. */
export function SpendAccessBox({ expiresAt, expiredAt, keyHeld }: { expiresAt: string | null; expiredAt: string | null; keyHeld: boolean }) {
  const qc = useQueryClient();
  const save = useServerFn(setMySpendExpiry);
  const [pick, setPick] = useState<number | null>(null);
  const set = useMutation({
    mutationFn: (days: 0 | 7 | 30 | 90) => save({ data: { days } }),
    onSuccess: () => { setPick(null); return qc.invalidateQueries({ queryKey: ["hme-link"] }); },
  });
  const stage = spendStage({ expiresAt, expiredAt, hasKey: keyHeld, nowMs: Date.now() });

  if (stage === "ended") {
    return (
      <div className="rounded-md border border-warn/60 bg-surface px-3 py-3" role="status" data-testid="spend-access-ended">
        <p className="flex items-center gap-2 font-semibold text-foreground"><Hourglass className="size-4 shrink-0" aria-hidden="true" /> Spending access ended {when(expiredAt!)}</p>
        <p className="mt-1 text-xs">
          Seeds erased its key on the date you chose. You can still see your balances, history and trades here, but Seeds can't place orders, swap, sell P2P or withdraw for you.
          To trade again, link the same wallet again: same pocket, same addresses, nothing moves.
        </p>
      </div>
    );
  }
  if (!keyHeld) return null;

  return (
    <div className="rounded-md border border-border bg-surface px-3 py-3" data-testid="spend-access">
      <p className="flex items-center gap-2 font-semibold text-foreground"><Hourglass className="size-4 shrink-0" aria-hidden="true" /> Spending access expires</p>
      <p className="mt-1 text-xs" role="status">
        {stage === "never"
          ? "Never. Seeds keeps its sealed key until you revoke. Optional: pick an end date and Seeds erases the key by itself."
          : stage === "waiting"
            ? `Your end date (${when(expiresAt!)}) has passed. Seeds is keeping the key only until your unfinished trade, swap or withdrawal completes, then erases it.`
            : `${when(expiresAt!)} (${timeLeft(expiresAt!, Date.now())}). Seeds then erases its key; you keep your balances and history view, and link again to trade.`}
      </p>
      <fieldset className="mt-3">
        <legend className="text-xs text-muted-foreground">{stage === "never" ? "End it after" : "Change to (counted from now)"}</legend>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {SPEND_EXPIRY_CHOICES.map((d) => (
            <Button key={d} type="button" size="sm" variant={pick === d ? "default" : "outline"} aria-pressed={pick === d}
              disabled={set.isPending || (d === 0 && stage === "never")} onClick={() => setPick(d)}>
              {LABEL[d]}
            </Button>
          ))}
        </div>
      </fieldset>
      {pick !== null ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" disabled={set.isPending} onClick={() => set.mutate(pick as 0 | 7 | 30 | 90)}>
            {set.isPending ? "Saving…" : pick === 0 ? "Save: never expires" : `Save: expires in ${LABEL[pick]}`}
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={set.isPending} onClick={() => setPick(null)}>Cancel</Button>
        </div>
      ) : null}
      {set.error ? <p role="alert" className="mt-2 text-xs text-destructive">{set.error.message}</p> : null}
      <p className="mt-2 text-xs">
        Two days before it ends, Seeds messages your Telegram with one-tap <b>Extend 7 days</b> / <b>Extend 30 days</b> buttons, and again in the last 6 hours.
        When it ends, open orders are cancelled and P2P listings come off the marketplace. A trade already under way is finished first.
        If you extend after your listings have come off, switch them back on in your P2P desk.
      </p>
    </div>
  );
}
