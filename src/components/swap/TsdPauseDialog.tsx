import { useState } from "react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { TSD_DIRECT_OPEN, TSD_ROUTE_APPROVAL_PAUSE } from "@/lib/xchain/tsd-route";

/** Explain a direct-route pause only while direct TSD swaps are closed. */
export function TsdPauseDialog({ tester = false }: { tester?: boolean }) {
  const [open, setOpen] = useState(true);
  if (!TSD_ROUTE_APPROVAL_PAUSE || TSD_DIRECT_OPEN || tester) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-md rounded-xl">
        <DialogHeader>
          <DialogTitle className="pr-6">TSD routes are down for an update</DialogTitle>
          <DialogDescription>
            New swaps that use TSD are temporarily paused while we finish an owner-approval and safety update.
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          You can still compare and use available routes that do not involve TSD. Closing this notice does not start or change a swap. Nothing was sent.
        </p>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button">Got it</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
