import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useLocation } from "@tanstack/react-router";
import { MessageSquareWarning, X } from "lucide-react";
import { useSession } from "@/hooks/use-session";
import { getQaState } from "@/lib/qa/qa.functions";
import { ReportDialog } from "./ReportDialog";

/** Closed with the × for this browser session; it comes back on the next visit, and /feedback always works. */
const CLOSED_KEY = "seeds-qa-closed";

/**
 * Floating "Feedback" button for the early-access group: only signed-in members with early access and admins
 * see it, and only while the QA switch in Admin → Bugs is on (the server decides both).
 * It sits bottom-left so it never sits under the help bubble (bottom-right), and its × closes
 * it for the rest of this browser session.
 */
export function FeedbackButton() {
  const { user } = useSession();
  const fetchState = useServerFn(getQaState);
  const state = useQuery({ queryKey: ["qa-state", user?.id ?? null], queryFn: () => fetchState(), enabled: !!user, staleTime: 300_000, retry: false });
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState(false);
  const { pathname } = useLocation();

  useEffect(() => {
    try { setClosed(sessionStorage.getItem(CLOSED_KEY) === "1"); } catch { /* private mode */ }
  }, []);
  const close = () => {
    setClosed(true);
    try { sessionStorage.setItem(CLOSED_KEY, "1"); } catch { /* private mode */ }
  };

  if (!user || !state.data?.tester || !state.data.enabled) return null;
  if (pathname.startsWith("/auth") || pathname.startsWith("/sso")) return null;

  return (
    <div data-qa-ui>
      {closed ? null : (
        <div className="fixed left-3 bottom-[calc(env(safe-area-inset-bottom)+1rem)] z-40 flex items-center gap-1 sm:left-5">
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="flex h-11 items-center gap-2 rounded-full bg-action px-4 text-sm font-semibold text-action-foreground shadow-lg transition-opacity hover:opacity-90"
          >
            <MessageSquareWarning className="h-4 w-4" />
            <span>Feedback</span>
          </button>
          <button
            type="button"
            onClick={close}
            aria-label="Close the Feedback button"
            title="Close"
            className="rounded-full border border-border bg-surface p-1.5 text-muted-foreground shadow-md hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      <ReportDialog open={open} onOpenChange={setOpen} recordingsEnabled={state.data.recordingsEnabled} />
    </div>
  );
}
