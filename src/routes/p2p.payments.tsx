import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, ExternalLink } from "lucide-react";
import {
  PAY_FIT_LABEL, PAY_LAW, PAY_LAW_SOURCES, PAY_REVIEWED, PAY_RULES, PAY_US, PAY_WORLD, PAY_WORLD_NOTES, PAY_WORLD_SOURCES,
  type PayFit, type PaySource,
} from "@/lib/p2p-seller-guide";

const title = "P2P Payment Methods Training — Getting Paid Safely as a Seller";
const description =
  "Training for Seeds P2P sellers: which payment methods fit crypto sales in the United States and other countries, what each provider's rules say, and how to avoid reversed payments.";

export const Route = createFileRoute("/p2p/payments")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: "P2P payment methods training for sellers" },
      { property: "og:description", content: description },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: PaymentsPage,
});

const FIT_TONE: Record<PayFit, string> = {
  good: "border-primary text-primary",
  care: "border-border text-foreground",
  avoid: "border-destructive text-destructive",
  unchecked: "border-border text-muted-foreground",
};

function Sources({ items }: { items: PaySource[] }) {
  if (!items.length) return null;
  return (
    <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <span>Source:</span>
      {items.map((s) => (
        <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-primary">
          {s.label} <ExternalLink aria-hidden className="size-3" />
        </a>
      ))}
    </p>
  );
}

function H2({ kicker, children, lead }: { kicker: string; children: React.ReactNode; lead?: string }) {
  return (
    <header className="max-w-3xl">
      <p className="font-mono text-[11px] font-semibold tracking-[0.22em] text-primary uppercase">{kicker}</p>
      <h2 className="mt-3 font-display text-3xl font-bold leading-[1.08] tracking-[-0.03em] text-foreground sm:text-4xl">{children}</h2>
      {lead ? <p className="mt-4 text-lg leading-relaxed text-muted-foreground">{lead}</p> : null}
    </header>
  );
}

function PaymentsPage() {
  return (
    <div className="mx-auto max-w-7xl px-5 py-8 sm:py-12">
      <header className="max-w-3xl">
        <p className="font-mono text-[11px] font-semibold tracking-[0.28em] text-primary uppercase">Seeds P2P · Seller training</p>
        <h1 className="mt-4 font-display text-4xl font-bold leading-[1.02] tracking-[-0.04em] text-foreground sm:text-6xl">Accept more payment methods, safely.</h1>
        <p className="mt-6 text-lg leading-relaxed text-muted-foreground">
          On Seeds P2P the buyer pays you directly, outside Seeds. That keeps your money in your own hands, and it means Seeds cannot pull a payment back for you. Every method you add brings more buyers and its own risks. This training covers both.
        </p>
        <p className="mt-4 text-sm text-muted-foreground">Provider rules were read on {PAY_REVIEWED}. They change; read the linked source before you rely on it.</p>
      </header>

      <section className="mt-16">
        <H2 kicker="Part 1 · Every method, every country">Seven rules that protect a seller.</H2>
        <ol className="mt-8 grid gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-2">
          {PAY_RULES.map((r, i) => (
            <li key={r.title} className="bg-background p-6">
              <p className="num font-mono text-xs text-primary">0{i + 1}</p>
              <h3 className="mt-2 font-display text-lg font-semibold text-foreground">{r.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{r.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="mt-20">
        <H2 kicker="Part 2 · United States" lead="Ranked from the best fit to the worst. The middle column is what the provider itself says, or what we could confirm about how the payment works.">
          US payment methods, one by one.
        </H2>
        <div className="mt-8 space-y-4">
          {PAY_US.map((m) => (
            <article key={m.method} data-testid={`pay-${m.fit}`} className="rounded-md border border-border p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-display text-xl font-semibold text-foreground">{m.method}</h3>
                <span className={`rounded-full border px-3 py-1 font-mono text-[11px] tracking-[0.14em] uppercase ${FIT_TONE[m.fit]}`}>{PAY_FIT_LABEL[m.fit]}</span>
              </div>
              <div className="mt-4 grid gap-5 md:grid-cols-2">
                <div>
                  <p className="font-mono text-[10px] tracking-[0.18em] text-muted-foreground uppercase">What we found</p>
                  <p className="mt-1 text-sm leading-relaxed text-foreground">{m.what}</p>
                </div>
                <div>
                  <p className="font-mono text-[10px] tracking-[0.18em] text-muted-foreground uppercase">What to do</p>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{m.watch}</p>
                </div>
              </div>
              <Sources items={m.sources} />
            </article>
          ))}
        </div>
      </section>

      <section className="mt-20">
        <H2 kicker="Part 3 · Other countries" lead="The local payment methods that P2P marketplaces commonly list, country by country.">
          Selling outside the United States.
        </H2>
        <div className="mt-8 grid gap-8 md:grid-cols-2">
          {PAY_WORLD.map((g) => (
            <div key={g.region}>
              <h3 className="font-mono text-[11px] font-semibold tracking-[0.2em] text-primary uppercase">{g.region}</h3>
              <dl className="mt-3 border-t border-border">
                {g.rows.map((r) => (
                  <div key={r.country} className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-4 border-b border-border py-3 text-sm">
                    <dt className="font-semibold text-foreground">{r.country}</dt>
                    <dd className="text-muted-foreground">{r.methods}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
        <ul className="mt-8 max-w-3xl list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
          {PAY_WORLD_NOTES.map((n) => <li key={n}>{n}</li>)}
        </ul>
        <Sources items={PAY_WORLD_SOURCES} />
      </section>

      <section className="mt-20">
        <H2 kicker="Part 4 · The law" lead="Selling crypto now and then is one thing. Doing it as a business is regulated in many places.">
          Know the rules where you live.
        </H2>
        <div className="mt-8 grid gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-2">
          {PAY_LAW.map((p) => (
            <div key={p.title} className="bg-background p-6">
              <h3 className="font-display text-lg font-semibold text-foreground">{p.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{p.body}</p>
            </div>
          ))}
        </div>
        <Sources items={PAY_LAW_SOURCES} />
      </section>

      <section className="mt-20 flex flex-wrap items-center gap-3 border-t border-border pt-8">
        <Link to="/p2p/sell" className="seed-btn w-auto!">Become a seller <ArrowRight aria-hidden className="size-4" /></Link>
        <Link to="/help/$slug" params={{ slug: "p2p-payments" }} className="seed-btn-ghost">Checks for each trade</Link>
        <Link to="/p2p" className="seed-btn-ghost">P2P marketplace</Link>
      </section>
    </div>
  );
}
