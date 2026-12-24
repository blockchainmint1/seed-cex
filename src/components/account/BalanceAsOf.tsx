import { LocalTime } from "@/components/site/LocalTime";
import { staleSymbolsText, type StaleBalances } from "@/lib/account/balance-as-of";

/** Audit BL1: says when a shown balance is an older copy, instead of passing it off as current. */
export function BalanceAsOf({ stale, className = "" }: { stale: StaleBalances | null; className?: string }) {
  if (!stale) return null;
  return (
    <p role="status" data-testid="balance-as-of" className={`text-xs text-muted-foreground ${className}`}>
      {staleSymbolsText(stale.symbols)} shown as of{" "}
      <LocalTime value={stale.at} options={{ hour: "2-digit", minute: "2-digit" }} /> — the network couldn't be read just now. Press Refresh to try again.
    </p>
  );
}
