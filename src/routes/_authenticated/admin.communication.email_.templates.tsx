import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Eye } from "lucide-react";
import { getEmailTemplates, previewEmailTemplate } from "@/lib/email-admin.functions";
import type { TemplateRow } from "@/lib/email-admin";
import { TabTitle } from "@/components/account/ui";
import { Loading, Panel } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export const Route = createFileRoute("/_authenticated/admin/communication/email_/templates")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "Email templates — Seeds admin" },
      { name: "description", content: "Every email Seeds can send: when it goes out, who gets it, its subject line, and a preview." },
      { property: "og:title", content: "Email templates — Seeds admin" },
      { property: "og:description", content: "The list of Seeds email templates, with a preview of each." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: TemplatesPage,
});

const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

function TemplatesPage() {
  const load = useServerFn(getEmailTemplates);
  const q = useQuery({ queryKey: ["admin-email-templates"], queryFn: () => load(), retry: false });
  const [open, setOpen] = useState<TemplateRow | null>(null);
  const rows = q.data?.templates ?? [];
  const groups = rows.reduce<{ group: string; who: string; rows: TemplateRow[] }[]>((acc, r) => {
    const last = acc[acc.length - 1];
    if (last && last.group === r.group) last.rows.push(r); else acc.push({ group: r.group, who: r.who, rows: [r] });
    return acc;
  }, []);

  return (
    <div className="space-y-5">
      <Link to="/admin/communication/email" className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft aria-hidden className="size-4" /> Back to Email
      </Link>
      <TabTitle title="Email templates" desc="Every email Seeds can send. Each row says when it goes out and shows its subject line with sample details. Preview opens the email exactly as it arrives; nothing is sent from this page." />
      {q.isPending ? <Loading /> : q.error ? <p role="alert" className="text-sm text-destructive">{errText(q.error)}</p> : (
        <>
          <p className="text-sm text-muted-foreground">{rows.length} templates in {groups.length} groups.</p>
          {groups.map((g) => (
            <Panel key={g.group} title={g.group} right={<span className="text-xs text-muted-foreground">{g.who}</span>}>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[44rem] text-sm">
                  <thead className="label-caps text-muted-foreground">
                    <tr className="border-b border-border">
                      <th scope="col" className="w-[22%] px-3 py-2 text-left font-normal">Email</th>
                      <th scope="col" className="w-[38%] px-3 py-2 text-left font-normal">Sent when</th>
                      <th scope="col" className="px-3 py-2 text-left font-normal">Subject (sample)</th>
                      <th scope="col" className="px-3 py-2 text-right font-normal"><span className="sr-only">Preview</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.rows.map((r) => (
                      <tr key={r.name} className="border-b border-border/50 align-top last:border-0">
                        <td className="px-3 py-3">
                          <div className="font-medium">{r.label}</div>
                          <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">{r.name}</div>
                        </td>
                        <td className="px-3 py-3 text-muted-foreground">{r.sentWhen}</td>
                        <td className="px-3 py-3">{r.subject}</td>
                        <td className="px-3 py-2 text-right">
                          <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => setOpen(r)}>
                            <Eye aria-hidden className="size-4" /> Preview<span className="sr-only"> {r.label}</span>
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          ))}
        </>
      )}
      <Dialog open={open !== null} onOpenChange={(o) => { if (!o) setOpen(null); }}>
        <DialogContent className="max-w-3xl">
          {open ? <Preview row={open} /> : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Preview({ row }: { row: TemplateRow }) {
  const render = useServerFn(previewEmailTemplate);
  const q = useQuery({ queryKey: ["admin-email-template", row.name], queryFn: () => render({ data: { name: row.name } }), retry: false, staleTime: 60_000 });
  return (
    <>
      <DialogHeader>
        <DialogTitle>{row.label}</DialogTitle>
        <DialogDescription>Subject: {q.data?.subject ?? row.subject}. Shown with sample details, not a real member's.</DialogDescription>
      </DialogHeader>
      {q.isPending ? <Loading /> : q.error ? <p role="alert" className="text-sm text-destructive">{errText(q.error)}</p>
        : <iframe title={`Preview of ${row.label}`} sandbox="" srcDoc={q.data.html} className="h-[36rem] w-full rounded-sm border border-border bg-white" />}
    </>
  );
}
