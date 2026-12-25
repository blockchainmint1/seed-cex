import { Link } from "@tanstack/react-router";

export const TRADE_ADMIN_PATHS = ["/admin/markets", "/admin/markets/paths", "/admin/issues", "/admin/resolved-issues", "/admin/lessons", "/admin/tsd-swaps"] as const;

const TABS = [
  { to: "/admin/markets", label: "Orders & trades" },
  { to: "/admin/markets/paths", label: "Paths" },
  { to: "/admin/issues", label: "Team issues" },
  { to: "/admin/resolved-issues", label: "Resolved issues" },
  { to: "/admin/lessons", label: "Lessons" },
  { to: "/admin/tsd-swaps", label: "Stuck TSD swaps" },
] as const;

export function TradeTabs() {
  return <div className="mb-6 min-w-0">
    <p className="font-mono text-[11px] tracking-[0.28em] text-primary uppercase">Trading</p>
    <nav aria-label="Trading sections" className="mt-2 flex gap-1 overflow-x-auto border-b border-border">
      {TABS.map((tab) => <Link key={tab.to} to={tab.to} activeOptions={{ exact: true, includeSearch: false }}
        className="-mb-px whitespace-nowrap border-b-2 border-transparent px-4 py-2.5 text-sm text-muted-foreground hover:text-foreground data-[status=active]:border-primary data-[status=active]:font-semibold data-[status=active]:text-foreground">
        {tab.label}
      </Link>)}
    </nav>
  </div>;
}