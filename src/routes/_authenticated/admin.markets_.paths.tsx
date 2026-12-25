import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, ChevronDown, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { Note, TabTitle, fieldLabel, inputCls } from "@/components/account/ui";
import { Loading } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { fmtAgo } from "@/lib/format";
import { getAdminPaths, saveAdminPath } from "@/lib/paths/paths.functions";
import { OTHER_SWITCHES, PATHS, PATH_BY_KEY, PATH_GROUPS, PATH_OFF_EFFECT, PATH_STATE_LABEL, PATH_TIMING, pathChangeProblem, savedMessage, type PathKey, type PathState } from "@/lib/paths/registry";
import type { PathEvent, PathRow, PathServerStatus } from "@/lib/paths/paths.server";

const fmtTime = (iso: string) => `${new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: "UTC" })} UTC`;

export const Route = createFileRoute("/_authenticated/admin/markets_/paths")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Paths — Seeds admin" },
      { name: "description", content: "Every money path on Seeds: test it, keep notes, and open it when it works." },
      { property: "og:title", content: "Paths — Seeds admin" },
      { property: "og:description", content: "Owner switches for swaps, bridges, coins, the order book and P2P." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: PathsPage,
});

const TONE: Record<PathState, string> = {
  off: "border-border bg-muted text-muted-foreground",
  testers: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  open: "border-primary/40 bg-primary/10 text-primary",
};
const SHORT: Record<PathState, string> = { off: "Off", testers: "Early access", open: "Open" };

function PathsPage() {
  const load = useServerFn(getAdminPaths);
  const q = useQuery({ queryKey: ["admin-paths"], queryFn: () => load(), refetchOnWindowFocus: false });
  const rows = useMemo(() => new Map((q.data?.rows ?? []).map((r) => [r.key, r])), [q.data]);
  const counts = useMemo(() => {
    const c = { off: 0, testers: 0, open: 0, tested: 0 };
    for (const r of q.data?.rows ?? []) { c[r.state]++; if (r.testedAt) c.tested++; }
    return c;
  }, [q.data]);

  return (
    <div className="space-y-5">
      <TabTitle
        title="Paths"
        desc="Every way money moves on Seeds. Test a path with real coins, write down what happened, and open it when it works."
        right={<Button asChild variant="outline" size="sm"><Link to="/admin/markets">Orders & trades</Link></Button>}
      />
      {q.isPending ? <Loading /> : q.error || !q.data ? <p role="alert" className="text-sm text-destructive">Couldn't load the paths. Refresh to retry. Nothing was changed.</p> : (
        <>
          <p className="text-sm text-muted-foreground">
            <b className="text-foreground">{counts.open}</b> open to all members · <b className="text-foreground">{counts.testers}</b> early access only · <b className="text-foreground">{counts.off}</b> off ·{" "}
            <b className="text-foreground">{counts.tested}</b> of {PATHS.length} marked tested
          </p>
          <Note tone="info">
            <b>Early access</b> means admins and the members you switched on in Admin → Accounts. Use it to test a path yourself before members can reach it.
          </Note>
          <ServerLine server={q.data.server} differs={PATHS.filter((p) => q.data!.serverStates[p.key] !== rows.get(p.key)?.state).map((p) => p.name)} />
          <details className="rounded-sm border border-border bg-surface px-4 py-3 text-sm">
            <summary className="cursor-pointer font-semibold">What a saved change does, and when</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
              {PATH_TIMING.map((line) => <li key={line}>{line}</li>)}
              <li>{PATH_OFF_EFFECT}</li>
            </ul>
          </details>
          {PATH_GROUPS.map((group) => {
            const list = PATHS.filter((p) => p.group === group);
            if (!list.length) return null;
            return (
              <section key={group} className="space-y-2">
                <h2 className="font-display text-sm font-bold uppercase tracking-widest text-muted-foreground">{group}</h2>
                <div className="divide-y divide-border rounded-sm border border-border bg-surface">
                  {list.map((p) => <PathCard key={p.key} pathKey={p.key} row={rows.get(p.key)!} events={q.data!.events.filter((e) => e.key === p.key)} />)}
                </div>
              </section>
            );
          })}
          <section className="space-y-2">
            <h2 className="font-display text-sm font-bold uppercase tracking-widest text-muted-foreground">Switched somewhere else, or not a switch</h2>
            <ul className="divide-y divide-border rounded-sm border border-border bg-surface text-sm">
              {OTHER_SWITCHES.map((o) => (
                <li key={o.name} className="px-4 py-3">
                  <p className="font-semibold">{o.name} {o.where ? <Link to={o.where as string} className="ml-2 text-xs font-normal text-primary hover:underline">Open its page</Link> : null}</p>
                  <p className="mt-0.5 text-muted-foreground">{o.note}</p>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

/** What the server answering this page is deciding by. "Saved" above is the database; this is the copy the gates read. */
function ServerLine({ server, differs }: { server: PathServerStatus; differs: string[] }) {
  if (server.failingSince || differs.length) {
    return (
      <Note tone="warn">
        <b>The server is not deciding by what is saved.</b>{" "}
        {server.failingSince ? `It could not read the switches at ${fmtTime(server.failingSince)} and is using ${server.lastGoodReadAt ? `its copy from ${fmtTime(server.lastGoodReadAt)}` : "the built-in starting states"}. ` : ""}
        {differs.length ? `Different from what is saved: ${differs.join(", ")}. ` : ""}
        It tries again on every request. Reload this page in a few seconds; if this stays, tell the developer before relying on any switch.
      </Note>
    );
  }
  return <p className="text-xs text-muted-foreground">Server check: the server answering this page read the switches at {server.lastGoodReadAt ? fmtTime(server.lastGoodReadAt) : "—"} and is deciding by what is saved.</p>;
}

function PathCard({ pathKey, row, events }: { pathKey: PathKey; row: PathRow; events: PathEvent[] }) {
  const def = PATH_BY_KEY[pathKey];
  const qc = useQueryClient();
  const save = useServerFn(saveAdminPath);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<PathState>(row.state);
  const [notes, setNotes] = useState(row.notes);
  const [tested, setTested] = useState(false);
  const dirty = state !== row.state || notes !== row.notes || tested;
  const problem = pathChangeProblem({ key: pathKey, state, notes });
  const choices: PathState[] = def.testerStage ? ["off", "testers", "open"] : ["off", "open"];

  const m = useMutation({
    mutationFn: () => save({ data: { key: pathKey, state, notes, tested } }),
    onSuccess: async (r) => {
      // Three separate facts: saved, the server's copy, and open pages.
      const msg = savedMessage(def.name, r.state, r.serverHasIt);
      if (r.serverHasIt) toast.success(msg, { duration: 12_000 }); else toast.warning(msg, { duration: 20_000 });
      setTested(false);
      // This browser shows the new state now; the root route reloads the switches for every form.
      await Promise.all([qc.invalidateQueries({ queryKey: ["admin-paths"] }), router.invalidate()]);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't save the path."),
  });

  function submit() {
    if (problem) return;
    // Opening to everyone is the one step that reaches members, so it asks first.
    if (state === "open" && row.state !== "open") {
      const untested = !row.testedAt && !tested ? " It is not marked as tested." : "";
      if (!window.confirm(`Open “${def.name}” to all members?${untested}`)) return;
    }
    m.mutate();
  }

  return (
    <div className="px-4 py-3">
      <button type="button" className="flex w-full items-start gap-3 text-left" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className={`mt-0.5 shrink-0 rounded-sm border px-2 py-0.5 text-xs font-semibold ${TONE[row.state]}`}>{SHORT[row.state]}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{def.name}</span>
          <span className="block text-sm text-muted-foreground">{def.what}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          {row.testedAt ? <span className="flex items-center gap-1 text-primary"><CheckCircle2 className="h-3.5 w-3.5" /> Tested {fmtAgo(row.testedAt)}</span> : <span>Not tested</span>}
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
        </span>
      </button>

      {open ? (
        <div className="mt-3 space-y-4 border-t border-border pt-3">
          {"caution" in def && def.caution ? <Note tone="warn">{def.caution}</Note> : null}
          {"whenOff" in def && def.whenOff ? <Note tone="info"><b>If you switch this off while it is in use:</b> {def.whenOff}</Note> : null}
          <div>
            <p className={fieldLabel}>How to test it</p>
            <p className="mt-1 flex items-center gap-1 text-sm">
              Start at: <span className="font-medium">{def.where}</span>
              {def.where.startsWith("/") ? <a href={def.where.split(" ")[0]} target="_blank" rel="noreferrer" className="text-primary" aria-label="Open the page in a new tab"><ExternalLink className="h-3.5 w-3.5" /></a> : null}
            </p>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
              {def.test.map((step) => <li key={step}>{step}</li>)}
            </ol>
          </div>

          <label className="block">
            <span className={fieldLabel}>Your notes</span>
            <textarea className={`${inputCls} mt-1 min-h-24`} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)}
              placeholder="What you tested, with which amounts, and what happened. Paste transaction links here." />
          </label>

          <fieldset>
            <legend className={fieldLabel}>Who can use it</legend>
            <div className="mt-1 flex flex-wrap gap-2">
              {choices.map((s) => (
                <label key={s} className={`cursor-pointer rounded-sm border px-3 py-1.5 text-sm ${state === s ? TONE[s] : "border-border text-muted-foreground"}`}>
                  <input type="radio" className="sr-only" name={`state-${pathKey}`} checked={state === s} onChange={() => setState(s)} />
                  {PATH_STATE_LABEL[s]}
                </label>
              ))}
            </div>
            {!def.testerStage ? <p className="mt-1 text-xs text-muted-foreground">This path can't be limited to early access: Open means every member at once. Don't open it only to test it.</p> : null}
          </fieldset>

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={tested} onChange={(e) => setTested(e.target.checked)} />
            I ran the test above with real coins and it worked. Stamp it as tested now.
          </label>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" size="sm" disabled={!dirty || Boolean(problem) || m.isPending} onClick={submit}>{m.isPending ? "Saving…" : "Save"}</Button>
            {problem ? <span role="alert" className="text-sm text-destructive">{problem}</span> : null}
            {!row.saved ? <span className="text-xs text-muted-foreground">Never changed here: this is how it ran before the switches existed.</span> : row.updatedAt ? <span className="text-xs text-muted-foreground">Last saved {fmtAgo(row.updatedAt)}.</span> : null}
          </div>

          {events.length ? (
            <div>
              <p className={fieldLabel}>History</p>
              <ul className="mt-1 space-y-1 text-xs text-muted-foreground">
                {events.slice(0, 8).map((e) => (
                  <li key={`${e.at}-${e.to}`}>
                    {fmtAgo(e.at)} · {e.by} · {e.from && e.from !== e.to ? `${SHORT[e.from as PathState] ?? e.from} → ${SHORT[e.to as PathState] ?? e.to}` : `kept ${SHORT[e.to as PathState] ?? e.to}`}
                    {e.tested ? " · marked tested" : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
