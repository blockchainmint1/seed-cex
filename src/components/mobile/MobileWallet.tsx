import { Link } from "@tanstack/react-router";
import { Wallet } from "lucide-react";
import { useSession } from "@/hooks/use-session";
import { fmtCoin, fmtUsd, usePocketBalances, usePocketLink } from "@/components/account/use-pocket";

/** Phone-model wallet card: the member's own live pocket total and coins, read-only. */
export function MobileWallet() {
  const { user, loading } = useSession();
  const link = usePocketLink();
  const l = user ? link.data ?? null : null;
  const { rows, total, unpriced, balances } = usePocketBalances(l?.addresses, l?.id);

  const shell = "rounded-2xl border border-border bg-surface p-5";
  if (loading || (user && link.isLoading)) return <div className={`${shell} h-32 animate-pulse`} aria-label="Loading wallet" />;

  if (!user)
    return (
      <div className={shell}>
        <p className="text-sm text-muted-foreground">My wallet</p>
        <p className="mt-1 text-base text-foreground">Sign in to see your coins here.</p>
        <Link to="/auth" search={{ redirect: "/mobile" }} className="mt-4 flex min-h-12 items-center justify-center rounded-xl bg-action font-semibold text-action-foreground">
          Sign in
        </Link>
      </div>
    );

  if (!l)
    return (
      <div className={shell}>
        <p className="text-sm text-muted-foreground">My wallet</p>
        <p className="mt-1 text-base text-foreground">Link your wallet to start trading. Your coins stay in your own wallet.</p>
        <Link to="/account" className="mt-4 flex min-h-12 items-center justify-center rounded-xl bg-action font-semibold text-action-foreground">
          Link my wallet
        </Link>
      </div>
    );

  const held = rows.filter((r) => (r.balance ?? 0) > 0).sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0));
  const arriving = rows.some((r) => r.arriving > 0);
  return (
    <Link to="/account" className={`block ${shell}`} aria-label="My wallet">
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Wallet className="size-4" aria-hidden /> My wallet
      </p>
      <p className="mt-1 font-display text-4xl font-semibold tracking-tight text-foreground">
        {balances.isLoading ? "…" : fmtUsd(total)}
      </p>
      {unpriced && <p className="text-xs text-muted-foreground">Some coins have no price yet and aren't counted.</p>}
      {arriving && <p className="text-xs text-muted-foreground">Some coins are still arriving.</p>}
      <ul className="mt-4 space-y-2">
        {held.slice(0, 4).map((r) => (
          <li key={`${r.asset.symbol}-${r.address}`} className="flex items-center justify-between text-sm">
            <span className="font-semibold text-foreground">{r.asset.symbol}</span>
            <span className="text-muted-foreground">
              {fmtCoin(r.balance)} · {fmtUsd(r.usd)}
            </span>
          </li>
        ))}
        {!balances.isLoading && held.length === 0 && <li className="text-sm text-muted-foreground">No coins yet — tap to add some.</li>}
      </ul>
    </Link>
  );
}
