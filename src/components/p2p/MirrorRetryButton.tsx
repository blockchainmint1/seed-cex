import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { retryMirrorConversion } from "@/lib/p2p.functions";
import { p2pErrorDetails } from "@/lib/p2p-errors";
import { proveTwoFactor } from "@/components/account/two-factor";
import { CodeField } from "@/components/account/CodeField";
import { Button } from "@/components/ui/button";

/** Admin-only (audit MR1): start a fresh TSD → USDC conversion after TSD Bridge refunded the first one. */
export function MirrorRetryButton({ tradeId, onDone }: { tradeId: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const retry = useServerFn(retryMirrorConversion);
  const m = useMutation({
    mutationFn: async () => {
      await proveTwoFactor(code);
      return retry({ data: { id: tradeId } });
    },
    onSuccess: () => {
      toast.success("Fresh conversion started", { description: "The buyer still receives USDC under the seller's same approval." });
      setOpen(false);
      setCode("");
      onDone();
    },
    onError: (e) => {
      const details = p2pErrorDetails(e, "trade");
      toast.error(details.title, { description: details.description });
    },
  });

  if (!open)
    return (
      <Button size="sm" variant="outline" className="mt-3" onClick={() => setOpen(true)} data-testid="mirror-retry-open">
        Admin: restart after a bridge refund
      </Button>
    );

  return (
    <div className="mt-3 space-y-3 rounded-sm border border-border bg-background p-3">
      <p className="text-sm">
        Use this only when TSD Bridge has refunded the seller&apos;s TSD. Seeds checks the refund with the bridge and on its own node, then starts one fresh conversion under the approval the seller already gave. If the refund is not confirmed, nothing happens.
      </p>
      <CodeField id={`mirror-retry-${tradeId}`} value={code} onChange={setCode} />
      <div className="flex gap-2">
        <Button size="sm" disabled={m.isPending || code.length !== 6} onClick={() => m.mutate()}>
          {m.isPending ? "Checking the refund…" : "Check refund and restart"}
        </Button>
        <Button size="sm" variant="ghost" disabled={m.isPending} onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </div>
  );
}
