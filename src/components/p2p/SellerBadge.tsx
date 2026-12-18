import { Link } from "@tanstack/react-router";
import { Pickaxe, ShieldCheck, Zap } from "lucide-react";
import { scoreTone } from "@/lib/p2p-config";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

export function PresenceBadge({ online }: { online: boolean }) {
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className={`cursor-help ${online ? "text-primary" : "text-muted-foreground"}`}>
            ● {online ? "Online" : "Offline"}
          </span>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs">
          {online
            ? "Active in the P2P desk within the last 10 minutes. This doesn't guarantee an immediate reply or release."
            : "No recent P2P desk activity, or marked Away. They may still be using other parts of Seeds. If their listing is visible, you can still open a trade, but may need to wait for a reply or release."}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export type Stats = {
  trades: number;
  completionRate: number;
  positive: number;
  negative: number;
  avgReleaseMin: number | null;
  avgResponseMin: number | null;
  volumeUsd: number;
  flags: number;
  score: number;
};

export function mins(m: number | null) {
  if (m === null) return "—";
  if (m < 1) return "<1 min";
  if (m < 60) return `${Math.round(m)} min`;
  return `${(m / 60).toFixed(1)} h`;
}

export function ScorePill({ score }: { score: number }) {
  return (
    <span
      title={`Seeds trust score: ${score} out of 100`}
      aria-label={`Seeds trust score: ${score} out of 100`}
      className={`inline-flex shrink-0 items-center gap-1 rounded-sm border border-border px-1.5 py-0.5 font-mono text-[11px] ${scoreTone(score)}`}
    >
      <ShieldCheck className="h-3 w-3" />
      {score}
    </span>
  );
}

export function MinerBadge() {
  const label = "Honest.Money miner — active mining reported by Honest.Money";
  return (
    <span data-testid="miner-badge" role="img" title={label} aria-label={label} className="inline-flex shrink-0 text-primary">
      <Pickaxe className="h-3.5 w-3.5" />
    </span>
  );
}

export function SellerBadge({ handle, stats, miner = false }: { handle: string; stats: Stats; miner?: boolean }) {
  const fb = stats.positive + stats.negative;
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2">
        <Link to="/p2p/seller/$handle" params={{ handle }} className="truncate font-semibold hover:text-primary">
          {handle}
        </Link>
        {miner ? <MinerBadge /> : null}
        <ScorePill score={stats.score} />
        {stats.avgReleaseMin !== null && stats.avgReleaseMin < 15 ? (
          <span title="Fast seller — average release time is under 15 minutes" aria-label="Fast seller — average release time is under 15 minutes" className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[10px] text-primary uppercase">
            <Zap className="h-3 w-3" /> fast
          </span>
        ) : null}
      </div>
      <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
        {stats.trades} trades · {Math.round(stats.completionRate * 100)}% done ·{" "}
        {fb ? `${Math.round((stats.positive / fb) * 100)}% 👍` : "no feedback"} · releases in {mins(stats.avgReleaseMin)}
        {stats.flags ? <span className="text-destructive"> · {stats.flags} flag{stats.flags > 1 ? "s" : ""}</span> : null}
      </div>
    </div>
  );
}
