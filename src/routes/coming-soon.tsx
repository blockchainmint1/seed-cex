import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, Bell, CalendarDays, Check, Clock, KeyRound, Link2, LineChart, UserRound, Video } from "lucide-react";
import { getIgniteSeats } from "@/lib/ignite.functions";
import { LAUNCH_DATE_LABEL } from "@/lib/launch";
import { LaunchCountdown } from "@/components/site/LaunchCountdown";
import { Button } from "@/components/ui/button";
import { RECORDING_NOTE } from "@/lib/ignite-registration";

export const Route = createFileRoute("/coming-soon")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: "Seeds Beta — Live trading · Full launch January 1, 2027" },
      { name: "description", content: "Seeds is in live beta testing. Trade from your own wallet now; full launch is January 1, 2027 at 00:00 UTC. Beta trading uses real funds." },
      { property: "og:title", content: "Seeds Beta — Full launch January 1, 2027" },
      { property: "og:description", content: "Trading is live in beta. Count down to the Seeds full launch at midnight UTC on January 1, 2027. Your coins remain in your own wallet." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ComingSoon,
});

const readyNow = [
  { icon: UserRound, title: "Set up your account", body: "Sign in with Honest.Money, a coin or another wallet." },
  { icon: Link2, title: "Link your trading wallet", body: "Connect your trading pocket. Linking doesn't move your coins; they stay in your own wallet." },
  { icon: Bell, title: "Choose your approval and alerts", body: "Choose PIN, Telegram or both for approvals, and set up your account protections." },
  { icon: LineChart, title: "Trade during beta", body: "Markets, P2P trades and supported swaps are live. Some features remain limited to approved beta testers." },
];

const betaNotes = [
  "Live trading uses real coins, not pretend balances.",
  "Start small and check the coin, network and fees.",
  "Some features and networks are still being tested.",
  "Report anything that doesn't look right to the Seeds team.",
];

function ComingSoon() {
  const seats = useQuery({ queryKey: ["ignite-seats"], queryFn: () => getIgniteSeats(), refetchInterval: 60_000 });
  const next = seats.data?.next ?? null;
  const seatLine = seats.data
    ? next ? `${seats.data.seatsLeft} of ${seats.data.capacity} seats left` : "No open class right now"
    : "Limited seats";

  return (
    <div className="mx-auto max-w-7xl px-5 pb-20 pt-12 lg:pt-20">
      {/* Hero */}
      <section className="grid gap-10 lg:grid-cols-[1.2fr_1fr] lg:items-end">
        <div>
          <p className="inline-flex items-center gap-2 rounded-full border border-destructive/60 px-3 py-1 font-mono text-[11px] font-semibold tracking-[0.2em] text-destructive uppercase">
            <AlertTriangle aria-hidden className="size-3.5" /> Beta mode · Trading is live
          </p>
          <h1 className="mt-6 font-display text-4xl font-bold leading-[1.05] tracking-[-0.03em] text-foreground sm:text-6xl">
            Seeds full launch
            <br />
            <span className="text-primary">{LAUNCH_DATE_LABEL}.</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg text-muted-foreground">
            Trading is live while we beta test Seeds. The full launch is at midnight UTC on January 1, 2027. Your coins stay in your own wallet, and beta trades use real funds.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg"><Link to="/markets">Explore live markets <ArrowRight aria-hidden className="size-4" /></Link></Button>
            <Button asChild size="lg" variant="outline"><Link to="/account">My account</Link></Button>
          </div>
        </div>
        <LaunchCountdown />
      </section>

      {/* Now vs launch */}
      <section className="mt-20 grid gap-4 lg:grid-cols-2">
        <div className="border-t border-primary/40 py-6 sm:py-8 lg:pr-8">
          <p className="font-mono text-[11px] tracking-[0.24em] text-primary uppercase">Ready now</p>
          <h2 className="mt-3 font-display text-2xl text-foreground sm:text-3xl">Join the live beta</h2>
          <ul className="mt-6 space-y-5">
            {readyNow.map(({ icon: Icon, title, body }) => (
              <li key={title} className="flex gap-4">
                <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary"><Icon aria-hidden className="size-4.5" /></span>
                <div>
                  <p className="font-semibold text-foreground">{title}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground">{body}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <div className="border-t border-border py-6 sm:py-8">
          <p className="font-mono text-[11px] tracking-[0.24em] text-muted-foreground uppercase">Before full launch</p>
          <h2 className="mt-3 font-display text-2xl text-foreground sm:text-3xl">Real trading. Still testing.</h2>
          <ul className="mt-6 space-y-3">
            {betaNotes.map((t) => (
              <li key={t} className="flex items-center gap-3 text-foreground">
                <Check aria-hidden className="size-4 shrink-0 text-primary" /> {t}
              </li>
            ))}
          </ul>
          <div className="mt-8 rounded-xl border border-destructive/50 bg-destructive/10 p-4 text-sm">
            <p className="font-semibold text-foreground">Use at your own risk.</p>
            <p className="mt-1 text-muted-foreground">
              Seeds is still being tested, but trades and network fees are real. Bugs, delays and losses are possible. Check every approval carefully and only trade amounts you can afford to lose. Read the{" "}
              <Link to="/risk" className="font-semibold text-foreground underline underline-offset-4">risk disclosure</Link>.
            </p>
          </div>
        </div>
      </section>

      {/* Ignite */}
      <section className="mt-20 overflow-hidden rounded-3xl border border-primary/40 bg-card">
        <div className="grid gap-10 p-6 sm:p-10 lg:grid-cols-[1.3fr_1fr]">
          <div>
            <p className="font-mono text-[11px] tracking-[0.24em] text-primary uppercase">Learn with To the Moon</p>
            <h2 className="mt-3 font-display text-3xl tracking-tight text-foreground sm:text-5xl">{next ? `Register for ${next.name}.` : "Join a To the Moon class."}</h2>
            <p className="mt-5 max-w-xl text-muted-foreground">
              To the Moon is our live crypto trading class, led by Bobby Gray, founder of the Honest Money Ecosystem. Live sessions walk you through setting up a wallet, getting into crypto and buying and selling on Seeds.
            </p>
            <ul className="mt-6 space-y-2 text-sm">
              {[
                "Your trade deposit comes back to you during the class for trading.",
                "Free for HME miners, plus a free Cold Storage Coin.",
                "Pay with crypto, or have someone pay for you with Peer Pay.",
                "Every session is recorded, so you can catch up later.",
              ].map((t) => (
                <li key={t} className="flex gap-3 text-foreground"><Check aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />{t}</li>
              ))}
            </ul>
          </div>
          <div className="flex flex-col justify-between gap-6 rounded-2xl border border-border bg-background p-6">
            <dl className="space-y-4">
              <div className="flex gap-3"><CalendarDays aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" /><div><dt className="sr-only">Dates</dt><dd className="font-semibold text-foreground">{next ? `${next.name} · ${next.dates}` : "New classes coming soon"}</dd></div></div>
              <div className="flex gap-3"><Clock aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" /><div><dt className="sr-only">Time</dt><dd className="text-foreground">{next?.time ?? "—"}</dd><dd className="text-sm text-muted-foreground">{next?.format ?? ""}</dd></div></div>
              <div className="flex gap-3"><Video aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" /><div><dt className="sr-only">Recording</dt><dd className="text-sm text-muted-foreground">{RECORDING_NOTE.replace(/^\*/, "")}</dd></div></div>
              <div className="flex gap-3"><KeyRound aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" /><div><dt className="sr-only">Seats</dt><dd className="font-semibold text-primary">{seatLine}</dd></div></div>
            </dl>
            <Link to={next ? "/to-the-moon/$slug" : "/to-the-moon"} params={{ slug: next?.slug ?? "" }} hash={next ? "reserve" : undefined} className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-action px-6 py-3 text-sm font-semibold text-action-foreground transition-[filter] hover:brightness-110">
              Reserve my seat <ArrowRight aria-hidden className="size-4" />
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
