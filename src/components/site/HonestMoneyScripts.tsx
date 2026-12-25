import { useEffect, useRef, useState } from "react";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { X } from "lucide-react";
import { HELP_WIDGET_CLOSED_KEY, HELP_WIDGET_SRC, scriptsToLoad, thirdPartyScriptsAllowed } from "@/lib/third-party-scripts";

const SCRIPTS: Array<{ src: string; attrs: Record<string, string>; defer?: boolean }> = [
  { src: "https://honest.money/hm.js", attrs: {} },
  {
    src: HELP_WIDGET_SRC,
    defer: true,
    attrs: { "data-ecosystem": "seeds", "data-brand-name": "Seeds", "data-context": "Seeds", "data-theme": "auto" },
  },
];

/** The widget draws these two elements itself (a round button and its panel); it gives them no id. */
const widgetParts = () => [
  ...document.querySelectorAll<HTMLElement>('body > button[aria-label="Get help"]'),
  ...document.querySelectorAll<HTMLElement>('body > iframe[title="Help Assistant"]'),
];

/**
 * Loads Honest.Money's referral script and help widget on public info pages only.
 * Once they have run, moving to a private page reloads it fresh so they never see
 * a signed-in Account, Admin, trading or wallet screen.
 *
 * The help bubble gets a small × from Seeds: it hides the bubble for the rest of this
 * browser session and the widget script is not added again until the next visit.
 */
export function HonestMoneyScripts() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const router = useRouter();
  const loaded = useRef(false);
  const [bubble, setBubble] = useState(false);

  useEffect(() => {
    if (thirdPartyScriptsAllowed(pathname)) {
      if (loaded.current) return;
      loaded.current = true;
      let helpClosed = false;
      try { helpClosed = sessionStorage.getItem(HELP_WIDGET_CLOSED_KEY) === "1"; } catch { /* private mode */ }
      for (const s of scriptsToLoad(SCRIPTS, helpClosed)) {
        if (document.querySelector(`script[src="${s.src}"]`)) continue;
        const el = document.createElement("script");
        el.src = s.src;
        if (s.defer) el.defer = true; else el.async = true;
        for (const [k, v] of Object.entries(s.attrs)) el.setAttribute(k, v);
        document.body.appendChild(el);
      }
      if (helpClosed) return;
      // Show the × only once the widget has drawn its button (it loads late, or not at all).
      let tries = 0;
      const timer = window.setInterval(() => {
        tries += 1;
        if (widgetParts().length) { setBubble(true); window.clearInterval(timer); }
        else if (tries > 40) window.clearInterval(timer);
      }, 500);
      return () => window.clearInterval(timer);
    } else if (loaded.current) {
      window.location.replace(router.state.location.href);
    }
  }, [pathname, router]);

  if (!bubble) return null;
  const close = () => {
    for (const el of widgetParts()) el.style.display = "none";
    setBubble(false);
    try { sessionStorage.setItem(HELP_WIDGET_CLOSED_KEY, "1"); } catch { /* private mode */ }
  };
  return (
    <button
      type="button"
      onClick={close}
      aria-label="Close the help button"
      title="Close"
      // Sits on the top-right edge of the widget's 56px bubble (20px from the corner), above its z-index.
      className="fixed bottom-[62px] right-[14px] z-[2147483647] rounded-full border border-border bg-surface p-1 text-muted-foreground shadow-md hover:text-foreground"
    >
      <X className="h-3 w-3" />
    </button>
  );
}
