import { ChevronDown } from "lucide-react";

/** Plain-words guide to Find my playbook. Numbers here must match playbookCandidates/rankPlaybooks in src/lib/ai/playbook.ts. */
export function PlaybookGuide({ total }: { total: number }) {
  const h = "font-display text-sm font-extrabold text-foreground";
  return (
    <details className="group rounded-sm border border-border bg-background">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-sm font-semibold text-primary">
        How does Find my playbook work?
        <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-4 border-t border-border p-3 text-sm text-muted-foreground">
        <section className="space-y-1">
          <h3 className={h}>What it is</h3>
          <p>A rule tester on autopilot. Your coins, dates, starting money, target shares and trading cost stay exactly as you set them. Only the <span className="font-semibold text-foreground">rules</span> change: when to trade and when to step aside into TSD. It tests {total} rule combinations on real past prices and ranks them.</p>
          <p>Think of it as asking: <em>"With my coins and my money, which way of managing them would have worked best, and can I trust that answer?"</em></p>
        </section>

        <section className="space-y-1">
          <h3 className={h}>What it tries</h3>
          <p><span className="font-semibold text-foreground">1. Hold the basket.</span> Keep all your coins at your chosen shares, and mix four switches:</p>
          <ul className="ml-5 list-disc space-y-0.5">
            <li><span className="text-foreground">How often to check:</span> daily, weekly or monthly.</li>
            <li><span className="text-foreground">When to sell a coin into TSD:</span> never, or when its price falls below its 20-, 50-, 100- or 200-day average (a common "the trend has turned" signal).</li>
            <li><span className="text-foreground">Stop-loss:</span> none, 15% or 25% — sell when a coin falls that far from its high.</li>
            <li><span className="text-foreground">Cash cushion:</span> always keep 0%, 10% or 25% in TSD.</li>
          </ul>
          <p><span className="font-semibold text-foreground">2. Ride the strongest</span> (only with 2 or more coins). Each week or month, hold only the 1–3 coins that rose most over the last 14, 30, 60 or 90 days. It can also skip coins below their 50- or 100-day average and keep 10% in TSD.</p>
          <p>Your own current settings are always tested too, so you can see how your plan stacks up.</p>
        </section>

        <section className="space-y-1">
          <h3 className={h}>How it picks — the honest part</h3>
          <ol className="ml-5 list-decimal space-y-0.5">
            <li><span className="text-foreground">The price history is split in two.</span> The newest slice (your "Fresh-data slice %", 30% unless you changed it) is set aside.</li>
            <li><span className="text-foreground">Ranking uses only the older part.</span> The newest prices stay hidden while it chooses.</li>
            <li><span className="text-foreground">Then every pick is graded on the hidden part</span> — that's the "Fresh" number.</li>
            <li>Each pick gets a badge:
              <ul className="ml-5 list-disc">
                <li><span className="font-semibold text-bid">Held up</span> — still in the top third on the hidden prices. The rule probably works.</li>
                <li><span className="font-semibold text-ask">Faded</span> — did well before but slipped afterwards. It probably just fitted the past.</li>
              </ul>
            </li>
          </ol>
          <p>Picking on the whole history would always find <em>something</em> that looks brilliant — like memorising last year's test answers. The hidden prices are the final exam.</p>
        </section>

        <section className="space-y-1">
          <h3 className={h}>"What matters most to you?"</h3>
          <ul className="ml-5 list-disc space-y-0.5">
            <li><span className="text-foreground">Most growth:</span> highest yearly growth, ignoring how bumpy the ride was.</li>
            <li><span className="text-foreground">Balanced:</span> growth minus the worst drop, so a huge crash counts against a plan.</li>
            <li><span className="text-foreground">Smoothest ride:</span> the worst drop counts three times as much as growth. Favors calm plans.</li>
          </ul>
        </section>

        <section className="space-y-1">
          <h3 className={h}>Reading a result card</h3>
          <ul className="ml-5 list-disc space-y-0.5">
            <li><span className="text-foreground">Before / worst drop:</span> growth and deepest fall on the older prices, the ones used to rank.</li>
            <li><span className="text-foreground">Fresh / worst drop:</span> the same rule on the hidden prices.</li>
            <li><span className="text-foreground">Trades · costs:</span> how many trades it made and what they'd cost at your trading-cost setting. A simulated cost, not a Seeds fee.</li>
            <li><span className="text-foreground">Days all in TSD:</span> how long the rule sat fully in cash.</li>
            <li><span className="text-foreground">Use this:</span> copies those rules into your plan so you can test it, lock it or (for testers) switch on real buying.</li>
          </ul>
          <p>Weekly top-ups are left out of these tests on purpose, so a deposit never looks like a gain.</p>
        </section>

        <section className="space-y-1">
          <h3 className={h}>Watch out for "Before: +0.0%"</h3>
          <p>A pick showing <span className="num text-foreground">+0.0%</span> growth and a <span className="num text-foreground">0.0%</span> drop before sat entirely in TSD during the older prices — for example, every coin was below its 200-day average, so it never bought. In a falling market, doing nothing beats losing, so it can rank #1. That isn't a winning strategy; it's the finder saying staying out was safest. Prefer picks marked <span className="font-semibold text-bid">Held up</span>.</p>
        </section>

        <section className="space-y-1">
          <h3 className={h}>The AI write-up</h3>
          <p>Every ranking and number comes from the same rule-testing engine as the plan tester and the daily plan check. "Explain these results" only puts those numbers into plain words — it isn't allowed to make up returns or suggest anything the engine didn't produce. Write-ups are limited per member per day.</p>
        </section>
      </div>
    </details>
  );
}
