import { LocalTime } from "@/components/site/LocalTime";
import { staleSymbolsText, type StaleBalances } from "@/lib/account/balance-as-of";

/** Audit BL1: says when a shown balance is an older copy, instead of passing it off as current. */
export function BalanceAsOf({ stale, className = "" }: { stale: StaleBalances | null; className?: string }) {
  if (!stale) return null;
  return (
    <p role="status" data-testid="balance-as-of" className={`text-xs text-muted-foreground ${className}`}>
      {staleSymbolsText(stale.symbols)} last read at{" "}
      <LocalTime value={stale.at} options={{ hour: "2-digit", minute: "2-digit" }} />. Press Refresh to try again.
    </p>
  );
}
