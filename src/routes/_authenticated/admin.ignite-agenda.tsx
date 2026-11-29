import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { MoonTabs } from "@/components/admin/MoonTabs";
import { TabTitle } from "@/components/account/ui";
import { Button } from "@/components/ui/button";
import { AGENDA, CLASS_MINUTES, QA_MINUTES, dayMinutes, totalQuestions } from "@/lib/ignite-agenda";

export const Route = createFileRoute("/_authenticated/admin/ignite-agenda")({
  staticData: { sitemap: false },
  head: () => ({ meta: [{ title: "To the Moon agenda — Seeds admin" }, { name: "robots", content: "noindex" }] }),
  component: AgendaPage,
});

function AgendaPage() {
  const [showAnswers, setShowAnswers] = useState(false);
  const total = totalQuestions();
  let n = 0;
  return (
    <div className="space-y-5">
      <MoonTabs />
      <TabTitle title="5-day training agenda"
        desc={`${CLASS_MINUTES} minutes of class + ${QA_MINUTES} minutes Q&A each day. 3 questions after every module, 1 point each — ${total} points total.`}
        right={<Button size="sm" variant="outline" onClick={() => setShowAnswers((v) => !v)}>{showAnswers ? "Hide answers" : "Show answer key"}</Button>} />
      <p className="text-sm text-muted-foreground">Modules marked <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-semibold">Suggested</span> were added to fill gaps — keep, edit or drop them. Grading: 90%+ Moon Landing, 75%+ Orbit, 60%+ Liftoff.</p>
      {AGENDA.map((d) => (
        <section key={d.day} className="rounded-xl border border-border bg-card p-5">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3">
            <h2 className="font-display text-xl font-extrabold">Day {d.day} — {d.title}</h2>
            <span className="shrink-0 text-xs text-muted-foreground">{dayMinutes(d)} min + {QA_MINUTES} Q&A</span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{d.goal}</p>
          <ol className="mt-4 space-y-4">
            {d.modules.map((m) => { n += 1; return (
              <li key={m.title} className="rounded-lg border border-border p-4">
                <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
                  <h3 className="min-w-0 font-semibold">M{n} · {m.title} {m.added ? <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-xs font-semibold">Suggested</span> : null}</h3>
                  <span className="shrink-0 text-xs text-muted-foreground">{m.minutes} min</span>
                </div>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{m.points.map((p) => <li key={p}>{p}</li>)}</ul>
                {m.quiz.length ? (
                  <div className="mt-3 rounded-md bg-muted/50 p-3">
                    <p className="text-xs font-semibold tracking-wide text-primary uppercase">Check-in · {m.quiz.length} points</p>
                    <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm">
                      {m.quiz.map((q) => (
                        <li key={q.q}>{q.q}
                          <ul className="mt-1 space-y-0.5">
                            {q.options.map((o, i) => (
                              <li key={o} className={showAnswers && i === q.answer ? "font-semibold text-primary" : "text-muted-foreground"}>
                                {String.fromCharCode(65 + i)}. {o}{showAnswers && i === q.answer ? " ✓" : ""}
                              </li>))}
                          </ul>
                        </li>))}
                    </ol>
                  </div>) : null}
              </li>); })}
          </ol>
        </section>
      ))}
    </div>
  );
}
