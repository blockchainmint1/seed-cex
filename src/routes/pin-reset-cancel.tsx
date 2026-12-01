import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { cancelPinResetByLink } from "@/lib/approval-pin/pin.functions";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/pin-reset-cancel")({
  staticData: { sitemap: false },
  validateSearch: (s: Record<string, unknown>) => ({ token: typeof s["token"] === "string" ? s["token"] : "" }),
  head: () => ({
    meta: [
      { title: "Cancel Seeds PIN reset — Seeds" },
      { name: "description", content: "Stop a Seeds PIN reset you didn't ask for." },
      { name: "robots", content: "noindex,nofollow" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: CancelPage,
});

function CancelPage() {
  const { token } = Route.useSearch();
  const cancel = useServerFn(cancelPinResetByLink);
  const [state, setState] = useState<"idle" | "busy" | "done" | "none">("idle");
  // A button, not an automatic cancel: email scanners open links on their own.
  async function go() {
    setState("busy");
    try { setState((await cancel({ data: { token } })).cancelled ? "done" : "none"); } catch { setState("none"); }
  }
  return (
    <div className="mx-auto max-w-7xl px-5 py-16">
      <div className="max-w-lg space-y-4 rounded-lg border border-border bg-card p-6">
        <h1 className="text-xl font-semibold">Cancel the Seeds PIN reset</h1>
        {state === "done" ? (
          <p className="text-sm">Cancelled. Your old PIN still works. If you didn't ask for this reset, sign out of Honest.Money everywhere and contact support@honest.money.</p>
        ) : state === "none" ? (
          <p className="text-sm text-muted-foreground">There's no waiting reset for this link. It may already be cancelled or finished.</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">Someone asked to replace your Seeds PIN without knowing the old one. It switches over after 24 hours unless you cancel it here.</p>
            <Button onClick={go} disabled={state === "busy" || !/^[0-9a-f]{64}$/.test(token)}>{state === "busy" ? "Cancelling…" : "Cancel the reset"}</Button>
          </>
        )}
      </div>
    </div>
  );
}
