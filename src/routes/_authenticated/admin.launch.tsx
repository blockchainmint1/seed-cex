import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2, Circle, Clock, Loader2 } from "lucide-react";
import { SECTIONS, STATUS_LABEL, progress, type Status } from "@/lib/launch-readiness";

export const Route = createFileRoute("/_authenticated/admin/launch")({
  staticData: { sitemap: false },
  head: () => ({ meta: [{ title: "Launch readiness — Seeds admin" }, { name: "robots", content: "noindex" }] }),
  component: LaunchReadinessPage,
});

const ICON: Record<Status, typeof Circle> = { done: CheckCircle2, doing: Loader2, waiting: Clock, todo: Circle };
const TONE: Record<Status, string> = {
  done: "text-primary", doing: "text-amber-600 dark:text-amber-400", waiting: "text-sky-600 dark:text-sky-400", todo: "text-muted-foreground",
};

function LaunchReadinessPage() {
  const all = progress(SECTIONS.flatMap((s) => s.items));
  return <section className="min-w-0 space-y-8">
    <header>
      <h2 className="font-display text-2xl font-bold">Launch readiness</h2>
      <p className="mt-1 text-sm text-muted-foreground">Everything left before full launch. Each feature opens on its own once it's tested and cleared — this page shows the list and changes nothing.</p>
      <div className="mt-4 flex items-center gap-3">
        <div className="h-3 flex-1 overflow-hidden rounded-full bg-muted"><div className="h-full bg-action" style={{ width: `${all.pct}%` }} /></div>
        <span className="shrink-0 text-sm font-semibold">{all.done} of {all.total} done</span>
      </div>
      <div className="mt-3 flex flex-wrap gap-4 text-xs">
        {(Object.keys(STATUS_LABEL) as Status[]).map((s) => { const I = ICON[s]; return <span key={s} className={`inline-flex items-center gap-1 ${TONE[s]}`}><I className="h-3.5 w-3.5" />{STATUS_LABEL[s]}</span>; })}
      </div>
    </header>
    {SECTIONS.map((sec) => { const p = progress(sec.items); return <article key={sec.id} className="rounded-xl border border-border p-5">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <div className="min-w-0"><h3 className="text-lg font-bold">{sec.title}</h3><p className="text-sm text-muted-foreground">{sec.why}</p></div>
        <span className="shrink-0 text-sm font-semibold">{p.done}/{p.total}</span>
      </div>
      <ul className="mt-4 space-y-2">
        {sec.items.map((it) => { const I = ICON[it.status]; return <li key={it.title} className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
          <I aria-label={STATUS_LABEL[it.status]} className={`mt-0.5 h-4 w-4 shrink-0 ${TONE[it.status]}`} />
          <div className="min-w-0"><p className={`text-sm ${it.status === "done" ? "text-muted-foreground line-through" : ""}`}>{it.title}</p>
            {it.note ? <p className="text-xs text-muted-foreground">{it.note}</p> : null}</div>
        </li>; })}
      </ul>
    </article>; })}
  </section>;
}
