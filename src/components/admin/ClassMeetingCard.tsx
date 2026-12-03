import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getClassMeetings, saveClassMeeting } from "@/lib/ignite-classes.functions";
import { Note, fieldLabel, inputCls } from "@/components/account/ui";
import { Button } from "@/components/ui/button";

/** Admin: the Zoom link + passcode confirmed students (and admins) see on a class page. Private; never in the site's code. */
export function ClassMeetingCard({ slugs }: { slugs: string[] }) {
  const qc = useQueryClient();
  const load = useServerFn(getClassMeetings);
  const save = useServerFn(saveClassMeeting);
  const q = useQuery({ queryKey: ["admin", "class-meetings"], queryFn: () => load() });
  const [slug, setSlug] = useState("ignite");
  const cur = q.data?.find((m) => m.slug === slug);
  const [form, setForm] = useState<{ label: string; url: string; passcode: string } | null>(null);
  const f = form ?? { label: cur?.label ?? "Friday Zoom Link", url: cur?.url ?? "", passcode: cur?.passcode ?? "" };
  const m = useMutation({
    mutationFn: () => save({ data: { slug, ...f } }),
    onSuccess: () => { setForm(null); void qc.invalidateQueries({ queryKey: ["admin", "class-meetings"] }); },
  });
  const options = [...new Set(["ignite", ...slugs])];
  return (
    <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
      <div>
        <p className="font-semibold">Class meeting link</p>
        <p className="text-sm text-muted-foreground">Shown only to signed-in confirmed students of that class and to admins. Leave the link empty and save to remove it.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1"><span className={fieldLabel}>Class</span>
          <select className={inputCls} value={slug} onChange={(e) => { setSlug(e.target.value); setForm(null); }}>
            {options.map((s) => <option key={s} value={s}>{s}</option>)}
          </select></label>
        <label className="space-y-1"><span className={fieldLabel}>Label</span>
          <input className={inputCls} value={f.label} onChange={(e) => setForm({ ...f, label: e.target.value })} /></label>
        <label className="space-y-1 sm:col-span-2"><span className={fieldLabel}>Zoom link</span>
          <input className={inputCls} value={f.url} placeholder="https://zoom.us/j/…" onChange={(e) => setForm({ ...f, url: e.target.value })} /></label>
        <label className="space-y-1"><span className={fieldLabel}>Passcode</span>
          <input className={inputCls} value={f.passcode} onChange={(e) => setForm({ ...f, passcode: e.target.value })} /></label>
      </div>
      {m.error ? <Note tone="warn">{m.error instanceof Error ? m.error.message : "Couldn't save."}</Note> : null}
      {m.isSuccess && !form ? <Note tone="ok">Saved.</Note> : null}
      <Button size="sm" disabled={m.isPending || !form} onClick={() => m.mutate()}>{m.isPending ? "Saving…" : "Save meeting link"}</Button>
    </div>
  );
}
