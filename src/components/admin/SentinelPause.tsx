import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Card, Note, fieldLabel, inputCls } from "@/components/account/ui";
import { Loading } from "@/components/admin/ui";
import { getSentinelPause, liftSentinelPause } from "@/lib/sentinel/pause.functions";
import { liftNoteProblem } from "@/lib/sentinel/pause";
import { fmtAgo } from "@/lib/format";

/** Admin → Settings: whether an HME Sentinel cutoff has trading paused, and the only way to reopen it. */
export function SentinelPause() {
  const load = useServerFn(getSentinelPause);
  const lift = useServerFn(liftSentinelPause);
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["admin-sentinel-pause"], queryFn: () => load(), retry: false, refetchInterval: 30_000 });
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const d = query.data;
  const problem = liftNoteProblem(note);

  return (
    <Card title="HME Sentinel trading pause">
      {query.isPending ? <Loading /> : query.error || !d ? (
        <p role="alert" className="text-sm text-destructive">Couldn't load the pause. Refresh to retry.</p>
      ) : !d.known ? (
        <p role="alert" className="text-sm text-destructive">Seeds can't read whether trading is paused, so new orders, sends, swaps, withdrawals, loans and sales are being refused. Refresh to retry.</p>
      ) : d.open.length === 0 ? (
        <p className="text-sm text-muted-foreground">Trading is open. If HME Sentinel cuts Seeds off from its AWS keys, new orders, matching, sends, swaps, withdrawals, loans and sales pause here until an admin reopens them.</p>
      ) : (
        <div className="space-y-3">
          <p role="alert" className="text-sm font-medium text-destructive">New orders, matching, sends, swaps, withdrawals, loans and sales are paused.</p>
          <ul className="space-y-1 text-sm">
            {d.open.map((p) => (
              <li key={`${p.incidentId}:${p.noticeType}`}>
                Cutoff <code>{p.incidentId}</code>: {p.noticeType === "sentinel.destroy" ? "pocket key scheduled for deletion" : "keys cut off"}, {fmtAgo(p.pausedAt)}
              </li>
            ))}
          </ul>
          <Note>Reopening changes nothing in AWS. Reopen only after the cutoff is resolved there and the keys work again; until then members would start orders and sends that cannot be signed.</Note>
          <label className={fieldLabel} htmlFor="sentinel-lift-note">Why it is safe to trade again</label>
          <textarea id="sentinel-lift-note" className={inputCls} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button
            disabled={busy || !!problem}
            onClick={async () => {
              setBusy(true); setError(null);
              try {
                await lift({ data: { note } });
                setNote("");
                await queryClient.invalidateQueries({ queryKey: ["admin-sentinel-pause"] });
              } catch (e) {
                setError(e instanceof Error ? e.message : "Couldn't reopen trading. Nothing was changed.");
              } finally { setBusy(false); }
            }}
          >
            {busy ? "Reopening…" : "Reopen trading"}
          </Button>
        </div>
      )}
    </Card>
  );
}
