import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeftRight, BookOpen, ChevronRight, CircleHelp, Home, LineChart, Sparkles, User, Wallet } from "lucide-react";
import { PAIRS } from "@/lib/chains";
import { MobileWallet } from "@/components/mobile/MobileWallet";

export const Route = createFileRoute("/mobile")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Seeds — Mobile model (draft)" },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  component: MobileModel,
});

const actions = [
  { to: "/markets", label: "Buy or sell", hint: "Pick a coin, set a price", icon: LineChart },
  { to: "/swap", label: "Swap", hint: "Change one coin into another", icon: ArrowLeftRight },
  { to: "/account", label: "My coins", hint: "Balances, add or send coins", icon: Wallet },
  { to: "/ai", label: "Ask Seeds AI", hint: "Get a plan in plain words", icon: Sparkles },
  { to: "/help", label: "Get help", hint: "Plain answers, step by step", icon: CircleHelp },
] as const;

const tabs = [
  { to: "/mobile", label: "Home", icon: Home },
  { to: "/markets", label: "Markets", icon: LineChart },
  { to: "/swap", label: "Swap", icon: ArrowLeftRight },
  { to: "/account", label: "Me", icon: User },
] as const;

function MobileModel() {
  const popular = PAIRS.filter((p) => ["TXC", "ISK", "ZCU", "BTC", "ETH"].includes(p.base)).slice(0, 5);
  return (
    <div className="mx-auto max-w-7xl px-5 py-6">
      <p className="mb-4 text-xs text-muted-foreground">
        Draft model of the phone experience — not linked anywhere yet.
      </p>
      <div className="mx-auto w-full max-w-sm overflow-hidden rounded-[2rem] border border-border bg-background shadow-sm">
        <div className="space-y-6 px-5 pt-7 pb-6">
          <div>
            <p className="text-sm text-muted-foreground">Welcome to Seeds</p>
            <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight text-foreground">
              What would you like to do?
            </h1>
          </div>

          <MobileWallet />

          <div className="grid gap-3">
            {actions.map(({ to, label, hint, icon: Icon }) => (
              <Link
                key={label}
                to={to}
                className="grid min-h-16 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 rounded-2xl border border-border bg-surface px-4 py-3 active:scale-[0.99]"
              >
                <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-action text-action-foreground">
                  <Icon className="size-5" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-base font-semibold text-foreground">{label}</span>
                  <span className="block text-sm text-muted-foreground">{hint}</span>
                </span>
                <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            ))}
          </div>

          <section>
            <h2 className="text-sm font-semibold text-foreground">Popular coins</h2>
            <ul className="mt-2 divide-y divide-border rounded-2xl border border-border">
              {popular.map((p) => (
                <li key={p.id}>
                  <Link
                    to={`/trade/${p.slug}` as "/trade/tsd-txc"}
                    className="flex min-h-14 items-center justify-between px-4 text-base"
                  >
                    <span className="font-semibold text-foreground">{p.base}</span>
                    <span className="flex items-center gap-1 text-sm text-muted-foreground">
                      Trade with {p.quote === p.base ? p.base : p.quote === "TSD" ? "TSD" : p.quote}
                      <ChevronRight className="size-4" aria-hidden />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          <Link
            to="/to-the-moon"
            className="flex items-center gap-3 rounded-2xl bg-primary/10 px-4 py-4 text-sm text-foreground"
          >
            <BookOpen className="size-5 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0">New here? Take a To the Moon class.</span>
          </Link>
        </div>

        <nav aria-label="Mobile tabs" className="grid grid-cols-4 border-t border-border bg-surface">
          {tabs.map(({ to, label, icon: Icon }) => (
            <Link
              key={label}
              to={to}
              className="flex min-h-16 flex-col items-center justify-center gap-1 text-xs text-muted-foreground"
              activeProps={{ className: "text-primary font-semibold" }}
              activeOptions={{ exact: true }}
            >
              <Icon className="size-5" aria-hidden />
              {label}
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );
}
