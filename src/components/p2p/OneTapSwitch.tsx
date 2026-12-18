import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { setP2pOneTap } from "@/lib/p2p.functions";
import { p2pErrorDetails } from "@/lib/p2p-errors";
import { proveTwoFactor } from "@/components/account/two-factor";
import { CodeField } from "@/components/account/CodeField";
import { Card } from "@/components/account/ui";
import { Button } from "@/components/ui/button";

/** The seller's own choice (off by default): release a paid sale with one Telegram tap, no sign-in. */
export function OneTapSwitch({ on }: { on: boolean }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [code, setCode] = useState("");
  const set = useServerFn(setP2pOneTap);
  const m = useMutation({
    mutationFn: async (next: boolean) => {
      if (next) await proveTwoFactor(code);
      return set({ data: { on: next } });
    },
    onSuccess: (r) => {
      toast.success(r.on ? "One-tap approval is on" : "One-tap approval is off");
      setAsking(false);
      setCode("");
      qc.invalidateQueries({ queryKey: ["p2p-me"] });
    },
    onError: (e) => {
      const d = p2pErrorDetails(e, "profile");
      toast.error(d.title, { description: d.description });
    },
  });
  return (
    <Card title="One-tap approval in Telegram" desc="Release a paid sale from your phone, without signing in to Seeds.">
      <div className="space-y-3 text-sm" data-testid="one-tap-switch">
        <p>
          Status: <b className={on ? "text-primary" : ""}>{on ? "On" : "Off"}</b>
        </p>
        <p className="text-muted-foreground">
          When a buyer marks a trade paid, Seeds sends a <b className="text-foreground">Tap to Approve</b> button to your Telegram. One tap sends the coins to that buyer. You can also reply to the message with a screenshot of the payment to keep on the trade record.
        </p>
        <p className="text-muted-foreground">
          Know the trade-off: with this on, anyone holding your unlocked Telegram could release a sale to a buyer who claims to have paid. With it off, a release also needs your Seeds sign-in. If you chose a Seeds PIN, you still enter it on Seeds.
        </p>
        {on ? (
          <Button variant="outline" disabled={m.isPending} onClick={() => m.mutate(false)}>{m.isPending ? "Switching off…" : "Switch off"}</Button>
        ) : asking ? (
          <div className="space-y-3 rounded-sm border border-border bg-background p-3">
            <CodeField id="p2p-one-tap-code" value={code} onChange={setCode} />
            <div className="flex gap-2">
              <Button disabled={m.isPending || code.length !== 6} onClick={() => m.mutate(true)}>{m.isPending ? "Switching on…" : "Confirm and switch on"}</Button>
              <Button variant="ghost" disabled={m.isPending} onClick={() => setAsking(false)}>Cancel</Button>
            </div>
          </div>
        ) : (
          <Button onClick={() => setAsking(true)}>Switch on</Button>
        )}
      </div>
    </Card>
  );
}
