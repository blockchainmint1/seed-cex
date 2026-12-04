import { Link } from "@tanstack/react-router";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { LaunchCountdown } from "./LaunchCountdown";

/** Site-wide live-beta notice; does not change trading permissions. */
export const BETA_BANNER_PARTS = [
  "BETA MODE",
  "TRADING IS LIVE",
  "USE AT YOUR OWN RISK",
] as const;

export function DemoBanner() {
  return (
    <Link
      to="/coming-soon"
      className="group block bg-banner text-banner-foreground transition-[filter] hover:brightness-110"
    >
      <div className="mx-auto flex max-w-7xl items-center justify-center gap-x-3 px-5 py-2 text-center">
        <AlertTriangle aria-hidden className="hidden size-4 shrink-0 sm:block" strokeWidth={2.25} />
        <div className="flex min-w-0 flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] font-extrabold uppercase leading-snug sm:text-xs">
        <p>
          {BETA_BANNER_PARTS.map((part, i) => (
            <span key={part}>
              {i > 0 ? <span aria-hidden className="mx-1.5 opacity-70 sm:mx-2">-</span> : null}
              <span className="whitespace-nowrap">{part}</span>{" "}
            </span>
          ))}
        </p>
        <span className="whitespace-nowrap"><LaunchCountdown compact /></span>
        <span className="whitespace-nowrap">01 Jan 2027 · 00:00 UTC</span>
        </div>
        <ArrowRight aria-hidden className="hidden size-4 shrink-0 transition-transform group-hover:translate-x-0.5 sm:block" strokeWidth={2.25} />
      </div>
    </Link>
  );
}
