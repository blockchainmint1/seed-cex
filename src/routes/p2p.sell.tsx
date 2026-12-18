import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Check, Info } from "lucide-react";
import {
  SELLER_FACTS, SELL_EARN, SELL_EXAMPLE_MARGINS, SELL_HEADLINE_FACTS, SELL_PROMISE, SELL_STEPS, SELL_STRAIGHT_TALK, SELL_TOOLS,
  salesToCoverPlan,
} from "@/lib/p2p-seller-guide";

const title = "Sell on Seeds P2P — Post Your Own Crypto Offers";
const description =
  "Become a Seeds P2P seller: post your own buy and sell offers, set your price and fee, and get paid directly. Seeds takes 0% of your trades. Posting offers is part of Seeds Pro.";

export const Route = createFileRoute("/p2p/sell")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: "Sell on Seeds P2P" },
      { property: "og:description", content: description },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SellPage,
});

const money = (n: number) => `$${n.toLocaleString("en-US")}`;

function Head({ n, kicker, children, lead }: { n: string; kicker: string; children: React.ReactNode; lead?: string }) {
  return (
    <header className="max-w-3xl">
      <p className="flex items-center gap-3 font-mono text-[11px] font-semibold tracking-[0.22em] text-primary uppercase">
        <span className="text-muted-foreground">{n}</span>
        <span className="h-px w-8 bg-border" />
        {kicker}
      </p>
      <h2 className="mt-4 font-display text-3xl font-bold leading-[1.08] tracking-[-0.03em] text-foreground sm:text-5xl">{children}</h2>
      {lead ? <p className="mt-5 text-lg leading-relaxed text-muted-foreground">{lead}</p> : null}
    </header>
  );
}

function SellPage() {
  return (
    <div className="mx-auto max-w-7xl px-5 py-8 sm:py-12">
      <section className="dark seed-lines relative overflow-hidden rounded-[20px] bg-background px-6 py-12 text-foreground sm:px-12 sm:py-20">
        <p className="font-mono text-[11px] font-semibold tracking-[0.28em] text-primary uppercase">Seeds P2P · Seller program</p>
        <h1 className="mt-5 max-w-4xl font-display text-5xl font-bold leading-[1.0] tracking-[-0.045em] sm:text-7xl">
          Run your own <span className="text-primary">crypto desk.</span>
        </h1>
        <p className="mt-7 max-w-2xl text-lg leading-relaxed text-muted-foreground sm:text-xl">{SELL_PROMISE}</p>
        <div className="mt-9 flex flex-wrap items-center gap-3">
          <Link to="/account/billing" className="seed-btn w-auto!">Join {SELLER_FACTS.planName} <ArrowRight aria-hidden className="size-4" /></Link>
          <Link to="/p2p/payments" className="seed-btn-ghost">Payment methods training</Link>
          <Link to="/p2p" className="seed-btn-ghost">See today's offers</Link>
        </div>
        <dl className="mt-14 grid grid-cols-2 gap-x-8 gap-y-8 border-t border-border pt-8 lg:grid-cols-4">
          {SELL_HEADLINE_FACTS.map((f) => (
            <div key={f.label}>
              <dd className="num font-display text-5xl font-bold tracking-[-0.04em] text-primary sm:text-6xl">{f.value}</dd>
              <dt className="mt-2 text-sm leading-snug text-muted-foreground">{f.label}</dt>
            </div>
          ))}
        </dl>
      </section>

      <section className="mt-20 sm:mt-28">
        <Head n="01" kicker="How you earn" lead="You are the business. Seeds gives you the marketplace, the safety checks and the customers' trust; what you charge is up to you.">
          Your price. Your fee. Your customers.
        </Head>
        <div className="mt-10 grid gap-px overflow-hidden rounded-md border border-border bg-border sm:grid-cols-2">
          {SELL_EARN.map((p) => (
            <div key={p.title} className="bg-background p-6">
              <h3 className="font-display text-xl font-semibold text-foreground">{p.title}</h3>
              <p className="mt-2 leading-relaxed text-muted-foreground">{p.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-20 sm:mt-28">
        <Head n="02" kicker="The arithmetic" lead={`${SELLER_FACTS.planName} costs ${money(SELLER_FACTS.monthlyUsd)} a month. This table shows how much you would need to sell in a month for your margin to equal that. It is arithmetic, not a forecast of what you will sell.`}>
          What it takes to cover the plan.
        </Head>
        <div className="mt-10 overflow-x-auto">
          <table className="w-full min-w-[28rem] text-left">
            <thead className="font-mono text-[11px] tracking-[0.18em] text-muted-foreground uppercase">
              <tr><th className="border-b border-border pb-3 pr-6">Your margin over market</th><th className="border-b border-border pb-3 pr-6">Sales that cover {money(SELLER_FACTS.monthlyUsd)}</th><th className="border-b border-border pb-3">You keep on each {money(1000)} sold</th></tr>
            </thead>
            <tbody>
              {SELL_EXAMPLE_MARGINS.map((m) => (
                <tr key={m} data-testid={`margin-${m}`}>
                  <td className="border-b border-border py-4 pr-6 font-display text-2xl font-bold text-foreground">{m}%</td>
                  <td className="num border-b border-border py-4 pr-6 font-display text-2xl font-bold text-primary">{money(salesToCoverPlan(m))}</td>
                  <td className="num border-b border-border py-4 text-lg text-muted-foreground">{money(1000 * m / 100)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-5 flex items-start gap-2 text-sm text-muted-foreground"><Info aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />Pay for 12 months up front ({money(SELLER_FACTS.yearlyUsd)}) and your plan runs for {SELLER_FACTS.yearlyMonths}. Network fees to send coins and any fee your bank or payment app charges are yours to cover.</p>
      </section>

      <section className="mt-20 sm:mt-28">
        <Head n="03" kicker="How to join" lead="From sign-in to your first offer.">
          Six steps to your first sale.
        </Head>
        <ol className="mt-10 border-t border-border">
          {SELL_STEPS.map((s, i) => (
            <li key={s.title} className="grid gap-2 border-b border-border py-6 sm:grid-cols-[5rem_18rem_minmax(0,1fr)] sm:items-baseline sm:gap-6">
              <span className="num font-display text-4xl font-bold tracking-[-0.04em] text-primary">0{i + 1}</span>
              <h3 className="font-display text-xl font-semibold text-foreground">{s.title}</h3>
              <p className="leading-relaxed text-muted-foreground">{s.body}</p>
            </li>
          ))}
        </ol>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link to="/account/billing" className="seed-btn w-auto!">Join {SELLER_FACTS.planName} <ArrowRight aria-hidden className="size-4" /></Link>
          <Link to="/account/p2p/listings" className="seed-btn-ghost">Go to My listings</Link>
        </div>
      </section>

      <section className="mt-20 sm:mt-28">
        <Head n="04" kicker="Seller tools" lead="Everything on this list is in the seller desk today.">
          Built for people who sell every day.
        </Head>
        <div className="mt-10 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
          {SELL_TOOLS.map((p) => (
            <div key={p.title} className="border-t border-border pt-5">
              <h3 className="font-display text-lg font-semibold text-foreground">{p.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{p.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-20 sm:mt-28">
        <Head n="05" kicker="One pot, two offers" lead="A TSD listing can also appear to buyers looking for USDC. You keep one listing and one TSD balance instead of funding two separate offers.">
          Hold TSD. Offer USDC too.
        </Head>
        <div className="mt-10 grid gap-px overflow-hidden rounded-md border border-border bg-border md:grid-cols-3">
          <div className="bg-background p-6"><h3 className="font-display text-xl font-semibold">One reservation</h3><p className="mt-2 leading-relaxed text-muted-foreground">Whether the buyer picks TSD or USDC, Seeds sets aside TSD from the same pot. A 3% cushion covers the conversion fee; whatever is not used stays with you.</p></div>
          <div className="bg-background p-6"><h3 className="font-display text-xl font-semibold">One exact approval</h3><p className="mt-2 leading-relaxed text-muted-foreground">After the buyer pays, your approval names the maximum TSD to convert and the exact USDC to send. Ordinary $250-per-swap and $1,000-per-day Seeds limits do not cap Pro mirror sales; the bridge's own minimums and maximums still apply.</p></div>
          <div className="bg-background p-6"><h3 className="font-display text-xl font-semibold">USDC or wait</h3><p className="mt-2 leading-relaxed text-muted-foreground">The buyer always gets USDC. If conversion stalls after payment, their reservation stays in place and delivery keeps waiting—never a surprise TSD substitute.</p></div>
        </div>
        <p className="mt-4 rounded-sm border border-primary/40 bg-primary/5 p-3 text-sm text-muted-foreground"><b className="text-foreground">Preview setup only:</b> you can prepare the USDC option on your listing, but buyers cannot open mirror trades until independent review and a small funded test.</p>
      </section>

      <section className="mt-20 sm:mt-28">
        <Head n="06" kicker="Getting paid" lead="The more ways you can safely accept payment, the more buyers you can serve. Some payment apps forbid crypto sales, and some payments can be pulled back after you release.">
          Accept more payment methods, safely.
        </Head>
        <div className="mt-8">
          <Link to="/p2p/payments" className="seed-btn w-auto!">Open the payment methods training <ArrowRight aria-hidden className="size-4" /></Link>
        </div>
      </section>

      <section className="mt-20 sm:mt-28">
        <Head n="07" kicker="Straight talk">Read this before you pay for Pro.</Head>
        <ul className="mt-8 max-w-3xl space-y-4">
          {SELL_STRAIGHT_TALK.map((t) => (
            <li key={t} className="flex gap-3 leading-relaxed text-muted-foreground"><Check aria-hidden className="mt-1 size-4 shrink-0 text-primary" />{t}</li>
          ))}
        </ul>
        <p className="mt-8 text-sm text-muted-foreground">
          New to P2P? Start with <Link to="/p2p/overview" className="font-semibold text-primary underline-offset-4 hover:underline">how Seeds P2P works</Link>.
        </p>
      </section>
    </div>
  );
}
