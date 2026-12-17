import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, BadgeCheck, Ban, Check, Clock, Download, Eye, Lock, MessagesSquare, Minus, Plus, ShieldCheck, X } from "lucide-react";
import { EmbeddedDeck } from "@/components/deck/embedded-player";
import { p2pSlides } from "@/components/deck/p2p-slides";
import { SiteLogo } from "@/components/site/SiteLogo";
import {
  P2P_APP_EXAMPLE, P2P_APP_POINTS, P2P_BUYER_POINTS, P2P_DISPUTE_STEPS, P2P_EMERGENCY, P2P_FACTS, P2P_FILES,
  P2P_HEADLINE_FACTS, P2P_PROMISE, P2P_PROTECTIONS, P2P_SCORE, P2P_SELLER_CONTROLS, P2P_SELLER_PRIVACY,
  P2P_STEPS, P2P_STRAIGHT_TALK, P2P_TAGLINE, P2P_WHY,
} from "@/lib/p2p-guide";

const title = "Seeds P2P Overview — How Buying and Selling Directly Works";
const description =
  "How the Seeds P2P marketplace works: pay a seller directly, coins come from the seller's own pocket, funds are checked on-chain, and Seeds never holds the money or the coins.";

export const Route = createFileRoute("/p2p/overview")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: "Seeds P2P: buy and sell crypto with real people" },
      { property: "og:description", content: description },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Overview,
});

const PROTECT_ICONS = [BadgeCheck, Eye, ShieldCheck, Clock, MessagesSquare, Ban];

function Head({ n, kicker, children, lead }: { n: string; kicker: string; children: React.ReactNode; lead?: string }) {
  return (
    <header className="max-w-3xl break-after-avoid">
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

function Overview() {
  return (
    <div className="mx-auto max-w-7xl px-5 py-8 sm:py-12">
      <article id="p2p-doc">
        {/* ---- cover ---- */}
        <section className="dark seed-lines relative overflow-hidden rounded-[20px] bg-background px-6 py-12 text-foreground sm:px-12 sm:py-20 print:rounded-none print:py-24">
          <div className="mb-12 hidden print:block"><SiteLogo className="h-[44px]" /></div>
          <p className="font-mono text-[11px] font-semibold tracking-[0.28em] text-primary uppercase">Seeds P2P · Overview</p>
          <h1 className="mt-5 max-w-4xl font-display text-5xl font-bold leading-[1.0] tracking-[-0.045em] sm:text-7xl lg:text-8xl">
            Buy and sell crypto with <span className="text-primary">real people.</span>
          </h1>
          <p className="mt-7 max-w-2xl text-lg leading-relaxed text-muted-foreground sm:text-xl">{P2P_PROMISE}</p>
          <div data-export-hide className="mt-9 flex flex-wrap items-center gap-3">
            <Link to="/p2p" className="seed-btn w-auto!">Browse offers <ArrowRight aria-hidden className="size-4" /></Link>
            <a href={P2P_FILES.overviewPdf} download="Seeds-P2P-Overview.pdf" className="seed-btn-ghost"><Download aria-hidden className="size-4" /> Overview (PDF)</a>
            <a href="#deck" className="seed-btn-ghost">See the deck</a>
          </div>
          <dl className="mt-14 grid grid-cols-2 gap-x-8 gap-y-8 border-t border-border pt-8 lg:grid-cols-4">
            {P2P_HEADLINE_FACTS.map((f) => (
              <div key={f.label}>
                <dd className="num font-display text-5xl font-bold tracking-[-0.04em] text-primary sm:text-6xl">{f.value}</dd>
                <dt className="mt-2 text-sm leading-snug text-muted-foreground">{f.label}</dt>
              </div>
            ))}
          </dl>
        </section>

        {/* ---- 01 why ---- */}
        <section className="mt-20 sm:mt-28">
          <Head n="01" kicker="Why P2P" lead="P2P is the simplest way from dollars to coins and back: one person pays another, and the coins change hands. Seeds adds the part strangers cannot do for each other, which is proof.">
            Getting into crypto should not mean handing your money to a middleman.
          </Head>
          <div className="mt-10 grid gap-5 lg:grid-cols-3">
            {P2P_WHY.map((p, i) => (
              <div key={p.title} className="break-inside-avoid border-t-2 border-primary bg-card p-6 sm:p-7">
                <span className="font-mono text-xs text-muted-foreground">0{i + 1}</span>
                <h3 className="mt-4 font-display text-xl font-semibold leading-tight text-foreground">{p.title}</h3>
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{p.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ---- 02 how ---- */}
        <section className="mt-20 sm:mt-28">
          <Head n="02" kicker="How a trade works" lead="Every trade follows the same five steps, and each one is visible to both sides in the trade room.">
            One trade, five steps.
          </Head>
          <ol className="mt-10 border-t border-border">
            {P2P_STEPS.map((s, i) => (
              <li key={s.title} className="grid break-inside-avoid gap-2 border-b border-border py-6 sm:grid-cols-[5rem_18rem_minmax(0,1fr)] sm:items-baseline sm:gap-6">
                <span className="num font-display text-4xl font-bold tracking-[-0.04em] text-primary">0{i + 1}</span>
                <h3 className="font-display text-xl font-semibold text-foreground">{s.title}</h3>
                <p className="leading-relaxed text-muted-foreground">{s.body}</p>
              </li>
            ))}
          </ol>
          <p className="mt-5 flex items-start gap-2 text-sm text-muted-foreground"><Lock aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />At no point do the coins or the dollars sit in an account that belongs to Seeds.</p>
        </section>

        {/* ---- 03 protections ---- */}
        <section className="mt-20 sm:mt-28">
          <Head n="03" kicker="What protects a trade" lead="Seeds does not ask you to trust a stranger. It checks what can be checked and shows you the result.">
            Built so nobody has to take anyone's word.
          </Head>
          <div className="mt-10 grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
            {P2P_PROTECTIONS.map((p, i) => {
              const Icon = PROTECT_ICONS[i] ?? ShieldCheck;
              return (
                <div key={p.title} className="break-inside-avoid bg-card p-6 sm:p-7">
                  <Icon aria-hidden className="size-6 text-primary" strokeWidth={1.75} />
                  <h3 className="mt-5 font-display text-lg font-semibold text-foreground">{p.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{p.body}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* ---- 04 buyers & sellers ---- */}
        <section className="mt-20 sm:mt-28">
          <Head n="04" kicker="For buyers" lead="Everything that decides whether a trade is right for you is on the screen before you commit a dollar.">
            Know before you pay.
          </Head>
          <ul className="mt-8 grid gap-x-10 gap-y-4 lg:grid-cols-2">
            {P2P_BUYER_POINTS.map((t) => (
              <li key={t} className="flex break-inside-avoid gap-3 leading-relaxed text-foreground"><Check aria-hidden className="mt-1 size-5 shrink-0 text-primary" />{t}</li>
            ))}
          </ul>
        </section>

        <section className="mt-20 sm:mt-28">
          <Head n="05" kicker="For sellers" lead="A listing is your own small shop. You decide the price, the fee, who you serve and when you are open.">
            Your shop, your rules.
          </Head>
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {P2P_SELLER_CONTROLS.map((p) => (
              <div key={p.title} className="break-inside-avoid rounded-xl border border-border p-6">
                <h3 className="font-display text-lg font-semibold text-foreground">{p.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{p.body}</p>
              </div>
            ))}
          </div>
          <div className="mt-6 flex break-inside-avoid gap-4 rounded-xl bg-surface p-6">
            <Eye aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
            <p className="leading-relaxed text-foreground"><b>Your balance stays private.</b> {P2P_SELLER_PRIVACY}</p>
          </div>
        </section>

        {/* ---- 06 reputation ---- */}
        <section className="mt-20 sm:mt-28">
          <Head n="06" kicker="Reputation" lead={P2P_SCORE.intro}>
            A track record you can read in one line.
          </Head>
          <div className="mt-10 grid gap-5 lg:grid-cols-3">
            <div className="break-inside-avoid rounded-xl border border-border p-6">
              <h3 className="font-mono text-[11px] font-semibold tracking-[0.18em] text-primary uppercase">Raises a score</h3>
              <ul className="mt-4 space-y-3 text-sm">{P2P_SCORE.raises.map((t) => <li key={t} className="flex gap-2.5"><Plus aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />{t}</li>)}</ul>
            </div>
            <div className="break-inside-avoid rounded-xl border border-border p-6">
              <h3 className="font-mono text-[11px] font-semibold tracking-[0.18em] text-destructive uppercase">Lowers a score</h3>
              <ul className="mt-4 space-y-3 text-sm">{P2P_SCORE.lowers.map((t) => <li key={t} className="flex gap-2.5"><Minus aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />{t}</li>)}</ul>
            </div>
            <div className="break-inside-avoid rounded-xl border border-border p-6">
              <h3 className="font-mono text-[11px] font-semibold tracking-[0.18em] text-muted-foreground uppercase">Shown on every seller</h3>
              <ul className="mt-4 space-y-3 text-sm">{P2P_SCORE.shown.map((t) => <li key={t} className="flex gap-2.5"><Check aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />{t}</li>)}</ul>
            </div>
          </div>
          <p className="mt-5 max-w-3xl text-sm leading-relaxed text-muted-foreground">{P2P_SCORE.ranking}</p>
        </section>

        {/* ---- 07 disputes ---- */}
        <section className="mt-20 sm:mt-28">
          <Head n="07" kicker="When a trade goes wrong" lead="Most trades end in minutes. For the ones that do not, there is a clear path and the coins cannot be pulled away while it runs.">
            Disputes are judged by traders and settled by Seeds.
          </Head>
          <div className="mt-10 grid gap-5 lg:grid-cols-3">
            {P2P_DISPUTE_STEPS.map((p, i) => (
              <div key={p.title} className="break-inside-avoid border-t-2 border-border bg-card p-6 sm:p-7">
                <span className="num font-display text-3xl font-bold text-primary">{i + 1}</span>
                <h3 className="mt-3 font-display text-lg font-semibold text-foreground">{p.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{p.body}</p>
              </div>
            ))}
          </div>
          <p className="mt-6 max-w-4xl break-inside-avoid border-l-2 border-primary pl-5 text-sm leading-relaxed text-muted-foreground">{P2P_EMERGENCY}</p>
        </section>

        {/* ---- 08 apps ---- */}
        <section className="mt-20 sm:mt-28">
          <Head n="08" kicker="For wallets, shops and communities" lead="The same seller list members see on Seeds is open to any app, so your customers can find a seller without leaving you until the moment they buy.">
            Open to any app. No sign-up.
          </Head>
          <div className="mt-10 grid gap-5 sm:grid-cols-2">
            {P2P_APP_POINTS.map((p) => (
              <div key={p.title} className="break-inside-avoid rounded-xl border border-border p-6">
                <h3 className="font-display text-lg font-semibold text-foreground">{p.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{p.body}</p>
              </div>
            ))}
          </div>
          <p className="mt-5 max-w-3xl text-sm leading-relaxed text-muted-foreground">{P2P_APP_EXAMPLE} An app only ever receives what is already public on Seeds. It never receives a member's identity, balance or payment details, and opening a trade always happens signed in on Seeds.</p>
          <p data-export-hide className="mt-4"><Link to="/api" hash="p2p" className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary">Developer guide <ArrowRight aria-hidden className="size-4" /></Link></p>
        </section>

        {/* ---- 09 coins ---- */}
        <section className="mt-20 sm:mt-28">
          <Head n="09" kicker="Coins and payments">What you can trade, and how you can pay.</Head>
          <div className="mt-10 grid gap-10 lg:grid-cols-2">
            <div className="break-inside-avoid">
              <h3 className="font-mono text-[11px] font-semibold tracking-[0.18em] text-muted-foreground uppercase">{P2P_FACTS.coins} coins</h3>
              <ul className="mt-4 grid grid-cols-2 gap-2">
                {P2P_FACTS.coinList.map((c) => (
                  <li key={c.id} className="flex items-baseline gap-3 rounded-lg border border-border px-4 py-3"><b className="font-display text-foreground">{c.id}</b><span className="truncate text-sm text-muted-foreground">{c.name}</span></li>
                ))}
              </ul>
            </div>
            <div className="break-inside-avoid">
              <h3 className="font-mono text-[11px] font-semibold tracking-[0.18em] text-muted-foreground uppercase">Ways to pay</h3>
              <ul className="mt-4 flex flex-wrap gap-2">
                {P2P_FACTS.methodList.map((m) => <li key={m} className="rounded-full border border-border px-4 py-2 text-sm text-foreground">{m}</li>)}
                <li className="rounded-full border border-dashed border-border px-4 py-2 text-sm text-muted-foreground">plus any method a seller names</li>
              </ul>
              <p className="mt-5 text-sm leading-relaxed text-muted-foreground">Seeds charges no fee on a P2P trade. A seller may charge their own fee, shown before the trade opens, and each blockchain charges its own small network fee.</p>
            </div>
          </div>
        </section>

        {/* ---- 10 straight talk ---- */}
        <section className="mt-20 sm:mt-28">
          <Head n="10" kicker="Straight talk" lead="An honest marketplace says where its protection ends.">
            What Seeds P2P does not do.
          </Head>
          <ul className="mt-8 grid gap-x-10 gap-y-4 lg:grid-cols-2">
            {P2P_STRAIGHT_TALK.map((t) => (
              <li key={t} className="flex break-inside-avoid gap-3 leading-relaxed text-foreground"><X aria-hidden className="mt-1 size-5 shrink-0 text-muted-foreground" />{t}</li>
            ))}
          </ul>
        </section>

        {/* ---- close ---- */}
        <section className="dark seed-lines mt-20 break-inside-avoid rounded-[20px] bg-background px-6 py-12 text-foreground sm:mt-28 sm:px-12 sm:py-16 print:rounded-none">
          <h2 className="max-w-3xl font-display text-4xl font-bold leading-[1.05] tracking-[-0.035em] sm:text-6xl">Find a seller. Pay them. <span className="text-primary">Get your coins.</span></h2>
          <p className="mt-5 max-w-2xl text-lg text-muted-foreground">{P2P_TAGLINE} Start at seeds.honest.money/p2p.</p>
          <div data-export-hide className="mt-8 flex flex-wrap gap-3">
            <Link to="/p2p" className="seed-btn w-auto!">Browse offers <ArrowRight aria-hidden className="size-4" /></Link>
            <Link to="/p2p/sell" className="seed-btn-ghost">Become a seller</Link>
            <Link to="/help" hash="p2p" className="seed-btn-ghost">P2P help guides</Link>
          </div>
          <p className="mt-10 font-mono text-[11px] tracking-[0.16em] text-muted-foreground uppercase">Seeds is part of the honest.money ecosystem · Not an offer or a promise of returns</p>
        </section>
      </article>

      {/* ---- deck (not part of the PDF) ---- */}
      <section id="deck" className="mt-20 scroll-mt-24 sm:mt-28">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-[11px] font-semibold tracking-[0.22em] text-primary uppercase">The deck</p>
            <h2 className="mt-3 font-display text-3xl font-bold tracking-[-0.03em] text-foreground sm:text-4xl">Seeds P2P in {p2pSlides.length} slides.</h2>
          </div>
          <p className="max-w-md text-sm text-muted-foreground">Use the arrows, swipe, or go full screen to present. The download is the same deck as a PDF.</p>
        </div>
        <div className="mt-6">
          <EmbeddedDeck slides={p2pSlides} label="Seeds P2P deck" pdfUrl={P2P_FILES.deckPdf} pdfName="Seeds-P2P-Deck.pdf" />
        </div>
      </section>
    </div>
  );
}
