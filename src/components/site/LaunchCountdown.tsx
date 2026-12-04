import { useEffect, useState } from "react";
import { LAUNCH_DATE_LABEL, LAUNCH_UTC, timeLeft } from "@/lib/launch";

/** Hydration-safe clock shared by the site banner and launch page. */
export function LaunchCountdown({ compact = false }: { compact?: boolean }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  const left = now === null ? null : timeLeft(now, LAUNCH_UTC);
  if (compact) {
    return (
      <span className="num inline-block" title={`${LAUNCH_DATE_LABEL} · 00:00 UTC`}>
        {left?.done ? "Full launch countdown complete" : `Full launch in ${left ? `${left.days}d ${String(left.hours).padStart(2, "0")}h ${String(left.minutes).padStart(2, "0")}m` : "—d —h —m"}`}
      </span>
    );
  }
  const cells: [string, number | null][] = [
    ["Days", left?.days ?? null],
    ["Hours", left?.hours ?? null],
    ["Minutes", left?.minutes ?? null],
  ];
  return (
    <div className="border-y border-border py-6 sm:py-8">
      <p className="text-xs font-semibold uppercase text-primary">{left?.done ? "Full launch countdown complete" : "Full launch in"}</p>
      <div className="mt-4 grid grid-cols-3 gap-3">
        {cells.map(([label, value]) => (
          <div key={label} className="py-3 text-center">
            <p className="num text-4xl font-bold text-foreground sm:text-5xl">{value === null ? "–" : String(value).padStart(2, "0")}</p>
            <p className="mt-2 text-xs uppercase text-muted-foreground">{label}</p>
          </div>
        ))}
      </div>
      <p className="mt-4 text-sm text-muted-foreground">{LAUNCH_DATE_LABEL} · 00:00 UTC (midnight)</p>
    </div>
  );
}