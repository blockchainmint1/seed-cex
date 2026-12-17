import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { LaunchCountdown } from "./LaunchCountdown";

/** Site-wide live-beta notice; does not change trading permissions. */
export const BETA_BANNER_TEXT = "Trading is live with real funds. Trades can't be undone, so start small.";

export function DemoBanner() {
  return (
    <Link
      to="/coming-soon"
      className="group block border-b border-banner-foreground/15 bg-banner text-banner-foreground transition-[filter] hover:brightness-125"
    >
      <div className="mx-auto flex max-w-7xl items-center justify-center gap-x-3 px-5 py-2 text-center">
        <div className="flex min-w-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs leading-snug">
          <span className="rounded-full bg-action px-2 py-0.5 text-[11px] font-bold uppercase text-action-foreground">Beta</span>
          <p className="font-medium">{BETA_BANNER_TEXT}</p>
          <span className="text-banner-foreground/75 sm:whitespace-nowrap">
            <LaunchCountdown compact /> · 01 Jan 2027 · 00:00 UTC
          </span>
        </div>
        <ArrowRight aria-hidden className="hidden size-4 shrink-0 transition-transform group-hover:translate-x-0.5 sm:block" strokeWidth={2.25} />
      </div>
    </Link>
  );
}
