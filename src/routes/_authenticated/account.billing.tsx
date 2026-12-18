import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Check, GraduationCap, Handshake } from "lucide-react";
import { getMyBilling, startPlanCheckout, startMinerMonth } from "@/lib/billing/plans.functions";
import { getIgniteSeats } from "@/lib/ignite.functions";
import { storedSignupRef } from "@/lib/referral-capture";
import {
  BENEFITS_ARE_DRAFT, FREE_PLAN, GRACE_DAYS, PLANS, YEARLY_MONTHS, YEARLY_PAID_MONTHS, type PlanId, type Term, planById, planPrice, purchaseBlock, purchaseKind, termLabel, topupSearch, usd,
  returnedPlanCheckoutId,
} from "@/lib/billing/plans";
import { BUNDLES, bundleBuyable, bundleCoinValue } from "@/lib/billing/bundles";
import { Button } from "@/components/ui/button";
import { Card, Note, TabTitle } from "@/components/account/ui";

export const Route = createFileRoute("/_authenticated/account/billing")({
  staticData: { sitemap: false },
  validateSearch: (search: Record<string, unknown>): { paid?: string } => {
    const paid = returnedPlanCheckoutId(search["paid"]);
    return paid ? { paid } : {};
  },
  head: () => ({
    meta: [
      { title: "Billing — Seeds Free, Starter and Pro plans, bundles and classes" },
      { name: "description", content: "Your Seeds plan and payments, starter coin bundles, and registration for the next To the Moon class." },
      { property: "og:title", content: "Billing — Seeds" },
      { property: "og:description", content: "Plans, starter bundles and class registration in one place." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: BillingTab,
});

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—");

function BillingTab() {
  const qc = useQueryClient();
  const activate = useServerFn(startMinerMonth);
  const miner = useMutation({
    mutationFn: () => activate(),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["my-billing"] }),
        qc.invalidateQueries({ queryKey: ["p2p-me"] }),
        qc.invalidateQueries({ queryKey: ["admin-users"] }),
      ]);
    },
  });
  const { paid } = Route.useSearch();
  const load = useServerFn(getMyBilling);
  const q = useQuery({
    queryKey: ["my-billing", paid ?? null],
    queryFn: () => load({ data: { paid: paid ?? null } }),
    // Back from checkout: keep asking until NectarPay's confirmation has landed.
    refetchInterval: (query) => (paid && !query.state.data?.invoices.some((i) => i.id === paid) ? 5_000 : false),
  });
  const [term, setTerm] = useState<Term>("year");
  const start = useServerFn(startPlanCheckout);
  const buy = useMutation({
    mutationFn: (plan: PlanId) => start({ data: { plan, term, origin: window.location.origin, ref: storedSignupRef() } }),
    onSuccess: (r) => { window.location.href = r.checkoutUrl; },
  });

  const d = q.data;
  const held = d?.plan ? { plan: d.plan.plan, paid_until: d.plan.paidUntil } : null;
  const cur = d?.plan ? planById(d.plan.plan) : null;
  const justPaid = paid ? d?.invoices.find((i) => i.id === paid) : undefined;

  return (
    <div className="space-y-5">
      <TabTitle title="Billing" desc="Your plan, starter bundles and class registration. Seeds never charges you automatically: every payment is one you start yourself." />

      {paid && !justPaid ? <Note>Waiting for NectarPay to confirm your payment. This usually takes a minute or two; the page updates on its own.</Note> : null}
      {justPaid?.status === "paid" ? <Note tone="ok">Payment received. Your {planById(justPaid.plan)?.name} plan is paid until {day(justPaid.periodEnd)}.</Note> : null}
      {q.isError ? <Note tone="warn">We couldn't load your billing details. Refresh to try again.</Note> : null}

      <Card title="Your plan">
        {q.isPending ? (
          <p className="text-sm text-muted-foreground">Checking your plan…</p>
        ) : !d?.plan || !cur || d.plan.state === "none" ? (
          <p className="text-sm text-muted-foreground">You're on <b className="text-foreground">Seeds Free</b>. Trading, deposits and withdrawals have no Seeds fee on any plan. Posting your own P2P offers needs Seeds Pro.</p>
        ) : (
          <div className="space-y-2 text-sm">
            <p className="font-display text-xl font-bold text-foreground">Seeds {cur.name}</p>
            {d.plan.state === "active" ? <p className="text-muted-foreground">Paid until <b className="text-foreground">{day(d.plan.paidUntil)}</b>. We'll remind you 5 days and 1 day before.</p> : null}
            {d.plan.state === "grace" ? <Note tone="warn">Your plan ran out on {day(d.plan.paidUntil)}. Its features keep working for {GRACE_DAYS} days while you renew.</Note> : null}
            {d.plan.state === "ended" ? <Note tone="warn">Your plan ran out on {day(d.plan.paidUntil)} and is paused. Renew below to switch it back on.</Note> : null}
          </div>
        )}
      </Card>

      {d?.minerMonth === "available" ? (
        <Card title="Your complimentary miner month" desc="Mine with Honest.Money? With 100 MH/s or more across all your chains, you qualify for one free month of Seeds Pro.">
          <p className="mb-4 text-sm text-muted-foreground">Start when you're ready. Joining Seeds or opening this page does not start your month. We'll verify your mining when you press the button. Nothing is charged, and there is no automatic renewal. Any existing plan time is preserved.</p>
          <Button onClick={() => miner.mutate()} disabled={miner.isPending}>
            {miner.isPending ? "Checking and starting…" : "Start my free Pro month"}
          </Button>
        </Card>
      ) : d?.minerMonth === "used" ? (
        <Note>Your complimentary miner month has already been granted. It is available once per member; your plan end date is shown above.</Note>
      ) : d?.minerMonth === "unavailable" ? (
        <Note>We couldn't check your miner gift right now. No month was started. Refresh to try again.</Note>
      ) : null}
      {miner.data ? <Note tone={miner.data.ok ? "ok" : "warn"}>{miner.data.message}</Note> : null}
      {miner.error ? <Note tone="warn">We couldn't confirm activation. Refresh to check your plan before trying again.</Note> : null}

      <Card
        title="Plans"
        desc={`Pay in crypto through NectarPay. Pay for ${YEARLY_PAID_MONTHS} months up front and get ${YEARLY_MONTHS}, or pay month by month and we'll remind you each time.`}
        right={
          <div role="group" aria-label="How to pay" className="inline-flex rounded-sm border border-border p-0.5 text-sm">
            {(["year", "month"] as const).map((t) => (
              <button
                key={t} type="button" aria-pressed={term === t} onClick={() => setTerm(t)}
                className={`rounded-sm px-3 py-1.5 font-semibold transition-colors ${term === t ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"}`}
              >
                {t === "year" ? "Yearly · 1 month free" : "Monthly"}
              </button>
            ))}
          </div>
        }
      >
        <div className="grid gap-4 md:grid-cols-3">
          <div data-testid="plan-free" className={`flex flex-col rounded-md border p-5 ${!cur || d?.plan?.state === "ended" || d?.plan?.state === "none" ? "border-primary" : "border-border"}`}>
            <p className="font-mono text-[11px] tracking-[0.24em] text-primary uppercase">Seeds {FREE_PLAN.name}</p>
            <p className="mt-3 font-display text-4xl font-extrabold text-foreground">$0</p>
            <p className="mt-1 text-sm text-muted-foreground">No payment, no end date.</p>
            <p className="mt-4 text-sm text-foreground">{FREE_PLAN.tagline}</p>
            <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
              {FREE_PLAN.live.map((b) => <li key={b} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> {b}</li>)}
            </ul>
          </div>
          {PLANS.map((p) => {
            const block = purchaseBlock(held, p.id);
            const kind = purchaseKind(held, p.id);
            const price = planPrice(p.id, term);
            return (
              <div key={p.id} data-testid={`plan-${p.id}`} className={`flex flex-col rounded-md border p-5 ${cur?.id === p.id && d?.plan?.state !== "ended" ? "border-primary" : "border-border"}`}>
                <p className="font-mono text-[11px] tracking-[0.24em] text-primary uppercase">Seeds {p.name}</p>
                <p className="mt-3 font-display text-4xl font-extrabold text-foreground">
                  {usd(p.monthlyUsd)}
                  <span className="ml-1 text-base font-medium text-muted-foreground">/ month</span>
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {term === "year" ? <>{usd(price)} paid once covers {YEARLY_MONTHS} months: {YEARLY_PAID_MONTHS} paid, 1 free.</> : <>{usd(price)} each month. No automatic charge.</>}
                </p>
                <p className="mt-4 text-sm text-foreground">{p.tagline}</p>
                {p.live.length ? (
                  <ul className="mt-3 space-y-2 text-sm text-foreground">
                    {p.live.map((b) => <li key={b} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> {b}</li>)}
                  </ul>
                ) : null}
                {BENEFITS_ARE_DRAFT ? <p className="mt-4 font-mono text-[11px] tracking-[0.18em] text-muted-foreground uppercase">Planned for {p.name}, not on yet</p> : null}
                {p.benefits.length ? (
                  <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
                    {p.benefits.map((b) => (
                      <li key={b} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> {b}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-3 text-sm text-muted-foreground">What's included is being finalised and will be listed here before plans open.</p>
                )}
                <div className="mt-5 flex-1" />
                {block ? (
                  <p className="text-sm text-muted-foreground">{block}</p>
                ) : d?.canBuy[p.id] ? (
                  <Button onClick={() => buy.mutate(p.id)} disabled={buy.isPending}>
                    {buy.isPending && buy.variables === p.id ? "Opening checkout…" : kind === "extend" ? `Add ${termLabel(term)} · ${usd(price)}` : kind === "upgrade" ? `Upgrade to ${p.name} · ${usd(price)}` : `Get ${p.name} · ${usd(price)}`}
                  </Button>
                ) : (
                  <Button disabled>Opens soon</Button>
                )}
              </div>
            );
          })}
        </div>
        {buy.error ? <p role="alert" className="mt-3 text-sm text-destructive">{buy.error instanceof Error ? buy.error.message : "Couldn't open the checkout."}</p> : null}
        <p className="mt-4 text-sm text-muted-foreground">
          Always free, with or without a plan: trading, ordinary swaps, buying from or selling to a P2P offer, deposits and withdrawals. A plan never stands between you and your own coins. Posting your own P2P offers is part of Seeds Pro.{" "}
          <Link to="/p2p/sell" className="font-semibold text-primary underline-offset-4 hover:underline">How selling on P2P works</Link>
        </p>
        <p className="mt-2 text-xs text-muted-foreground">
          Upgrading to Pro starts a new Pro period today. Adding time to the plan you're on extends it from its current end date. If you don't renew, nothing is charged; plan features pause {GRACE_DAYS} days after the paid-until date.
        </p>
      </Card>

      <Card title="Starter bundles" desc="Planned: choose a ready-made mix of coins and buy it from a matching P2P seller. The seller supplies the coins to your trading pocket; Seeds arranges the purchase, not the sale. Dollar allocations are shown below.">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {BUNDLES.map((b) => (
            <div key={b.id} data-testid={`bundle-${b.id}`} className="flex flex-col rounded-md border border-border p-5">
              <p className="font-mono text-[11px] tracking-[0.24em] text-primary uppercase">{b.name} bundle</p>
              <p className="mt-3 font-display text-4xl font-extrabold text-foreground">{b.priceUsd != null ? usd(b.priceUsd) : "Price coming"}</p>
              <p className="mt-1 text-sm text-muted-foreground">{usd(bundleCoinValue(b))} of coins. {b.blurb}</p>
              <ul className="mt-4 space-y-2 text-sm text-muted-foreground">
                {b.items.map((i) => (
                  <li key={i.label} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> {usd(i.usd)} of {i.label}</li>
                ))}
                {b.extras.map((x) => (
                  <li key={x} className="flex gap-2 text-foreground"><Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> {x}</li>
                ))}
              </ul>
              <div className="mt-5 flex-1" />
              <Button disabled>{bundleBuyable(b) ? `Get ${b.name}` : "Opens soon"}</Button>
            </div>
          ))}
          <div data-testid="bundle-mining" className="flex flex-col rounded-md border border-dashed border-border bg-muted/40 p-5 text-muted-foreground">
            <p className="font-mono text-[11px] tracking-[0.24em] uppercase">Mining bundle · planned</p>
            <p className="mt-3 font-display text-4xl font-extrabold">Trader + $995</p>
            <p className="mt-1 text-sm">Everything in Trader, plus 100 MH/s of mining power.</p>
            <p className="mt-4 text-sm">Coming soon. Mining arrangements, ongoing costs and terms are still being worked out. No mining purchase or activation is available yet.</p>
            <div className="mt-5 flex-1" />
            <Button variant="outline" disabled>Coming soon</Button>
          </div>
        </div>
        <p className="mt-4 text-sm text-muted-foreground">Bundle matching is coming soon. Before you pay, you will see the seller, exact coin amounts on each network, total price and payment instructions. If no seller can deliver the whole bundle, there is no order to pay. Seeds does not sell or supply these coins.</p>
        <p className="mt-4 flex items-start gap-2 text-xs text-muted-foreground">
          <Handshake className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <span>
            For a single-coin purchase today, <Link to="/p2p" search={topupSearch(100)} className="font-semibold text-primary underline-offset-4 hover:underline">buy TSD on the P2P marketplace</Link> with Zelle, Venmo, Cash App, a bank transfer or cash. This is not a bundle purchase. The seller sets the price and Seeds takes no cut.
          </span>
        </p>
      </Card>

      <ClassCard seats={d?.seats ?? []} />

      <Card title="Payment history">
        {!d?.invoices.length ? (
          <p className="text-sm text-muted-foreground">No plan payments yet. Class payments show on the class page.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left text-sm">
              <thead className="font-mono text-[10px] tracking-[0.18em] text-muted-foreground uppercase">
                <tr><th className="pb-2 pr-4">Paid</th><th className="pb-2 pr-4">Plan</th><th className="pb-2 pr-4">Covers</th><th className="pb-2 text-right">Amount</th></tr>
              </thead>
              <tbody className="divide-y divide-border">
                {d.invoices.map((i) => (
                  <tr key={i.id}>
                    <td className="py-2 pr-4">{day(i.paidAt)}</td>
                    <td className="py-2 pr-4">Seeds {planById(i.plan)?.name ?? i.plan} · {termLabel(i.term as Term)}</td>
                    <td className="py-2 pr-4 text-muted-foreground">
                      {i.status === "paid" ? `${day(i.periodStart)} – ${day(i.periodEnd)}` : i.status === "underpaid" ? "Part paid — we'll be in touch" : "Being reviewed by the team"}
                    </td>
                    <td className="py-2 text-right font-mono">{usd(i.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function ClassCard({ seats }: { seats: { slug: string; name: string }[] }) {
  const load = useServerFn(getIgniteSeats);
  const q = useQuery({ queryKey: ["ignite-seats"], queryFn: () => load(), staleTime: 60_000 });
  const next = q.data?.next ?? null;
  const hasNext = next ? seats.some((s) => s.slug === next.slug) : false;
  return (
    <Card title="To the Moon trading class" desc="Live trading education from Seeds. One payment gets you the live class, the recordings and the class materials.">
      {seats.length ? (
        <div className="mb-4 space-y-2">
          <p className="font-mono text-[10px] tracking-[0.18em] text-muted-foreground uppercase">Your classes</p>
          {seats.map((s) => (
            <Link key={s.slug} to="/to-the-moon/$slug" params={{ slug: s.slug }} className="flex items-center justify-between gap-3 rounded-md border border-border p-3 text-sm hover:border-primary">
              <span className="flex items-center gap-2 font-semibold text-foreground"><GraduationCap className="h-4 w-4 text-primary" /> {s.name}</span>
              <span className="text-primary">Open class materials</span>
            </Link>
          ))}
        </div>
      ) : null}
      {q.isPending ? (
        <p className="text-sm text-muted-foreground">Checking the next class…</p>
      ) : next && !hasNext ? (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-border p-4">
          <div className="min-w-0 text-sm">
            <p className="font-mono text-[10px] tracking-[0.18em] text-primary uppercase">Next class</p>
            <p className="mt-1 font-display text-xl font-bold text-foreground">{next.name}</p>
            <p className="mt-1 text-muted-foreground">{[next.dates, next.time].filter(Boolean).join(" · ")}</p>
            <p className="mt-1 text-muted-foreground">{next.price}{next.minersFree ? " · class fee waived for Honest.Money miners" : ""} · {q.data?.seatsLeft} seats left</p>
          </div>
          <Button asChild><Link to="/to-the-moon/$slug" params={{ slug: next.slug }}>Register for {next.name} <ArrowRight /></Link></Button>
        </div>
      ) : next ? (
        <p className="text-sm text-muted-foreground">You have a seat in {next.name}, the next class.</p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm text-muted-foreground">No class is open for registration right now.</p>
          <Button asChild variant="outline"><Link to="/to-the-moon">See the program <ArrowRight /></Link></Button>
        </div>
      )}
    </Card>
  );
}
