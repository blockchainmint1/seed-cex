import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { forceReleaseDispute } from "@/lib/p2p.functions";
import { p2pErrorDetails } from "@/lib/p2p-errors";
import { proveTwoFactor } from "@/components/account/two-factor";
import { CodeField } from "@/components/account/CodeField";
import { Button } from "@/components/ui/button";

/** Admin-only emergency bypass after a recorded Seeds technical failure. */
export function EmergencyReleaseButton({
  tradeId,
  crypto,
  asset,
  buyerAddress,
  onDone,
}: {
  tradeId: string;
  crypto: number;
  asset: string;
  buyerAddress: string;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState(false);
  const [forSeller, setForSeller] = useState<boolean | null>(null);
  const [code, setCode] = useState("");
  const force = useServerFn(forceReleaseDispute);
  const m = useMutation({
    mutationFn: async () => {
      if (forSeller == null) throw new Error("Record whether this release was for the seller or against them.");
      await proveTwoFactor(code);
      return force({ data: { id: tradeId, forSeller } });
    },
    onSuccess: (r) => {
      toast.success("Emergency release sent", {
        description: `${crypto} ${asset} · transaction ${r.txid}`,
      });
      setOpen(false);
      setCode("");
      setChecked(false);
      setForSeller(null);
      onDone();
    },
    onError: (e) => {
      const details = p2pErrorDetails(e, "trade");
      toast.error(details.title, { description: details.description });
    },
  });

  if (!open)
    return (
      <Button size="sm" variant="destructive" onClick={() => setOpen(true)}>
        Emergency release after system error
      </Button>
    );

  return (
    <div className="mt-3 space-y-3 rounded-sm border border-destructive/50 bg-destructive/5 p-3">
      <p className="flex items-start gap-2 text-sm font-semibold text-destructive">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> This sends the seller's coins without
        their Telegram approval.
      </p>
      <p className="text-sm">
        Send exactly{" "}
        <b>
          {crypto} {asset}
        </b>{" "}
        to the buyer address saved when the trade opened:
      </p>
      <p className="break-all rounded-sm border border-border bg-background p-2 font-mono text-xs">
        {buyerAddress}
      </p>
      <fieldset className="space-y-1.5">
        <legend className="text-sm font-semibold">Whom was this release for?</legend>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="radio"
            name={`release-for-seller-${tradeId}`}
            className="mt-1"
            checked={forSeller === true}
            onChange={() => setForSeller(true)}
          />
          <span>For the seller — they asked the team for help, or Seeds' own fault caused this.</span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="radio"
            name={`release-for-seller-${tradeId}`}
            className="mt-1"
            checked={forSeller === false}
            onChange={() => setForSeller(false)}
          />
          <span>Against the seller — the team released the coins despite the seller's objection.</span>
        </label>
      </fieldset>
      <p className="text-xs text-muted-foreground">
        This cannot be recalled. A recorded transaction or another release already in progress stops
        a second send.
      </p>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={checked}
          onChange={(e) => setChecked(e.target.checked)}
        />
        <span>I reviewed the payment evidence and confirmed the Seeds fault is fixed.</span>
      </label>
      <CodeField id={`emergency-release-${tradeId}`} value={code} onChange={setCode} />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="destructive"
          disabled={!checked || forSeller == null || code.length !== 6 || m.isPending}
          onClick={() => m.mutate()}
        >
          {m.isPending ? "Checking and sending…" : `Send ${crypto} ${asset} now`}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={m.isPending}
          onClick={() => {
            setOpen(false);
            setCode("");
            setChecked(false);
            setForSeller(null);
          }}
        >
          Back
        </Button>
      </div>
    </div>
  );
}
