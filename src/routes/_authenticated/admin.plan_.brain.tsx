import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Brain,
  Upload,
  Search,
  FileText,
  ArrowLeft,
  CheckCircle2,
  Lightbulb,
  AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  fileBrainConversation,
  searchBrainConversations,
  getBrainConversation,
  readBrainOriginal,
  reviewBrainItem,
  actOnBrainItem,
  getBrainPlanQueue,
} from "@/lib/brain.functions";
import { brainUpload, validBrainText, MAX_BRAIN_BYTES, MAX_BRAIN_PDF_BYTES } from "@/lib/brain";
import { streamBrainAnalysis } from "@/lib/brain-stream";
import { BrainItemExtras } from "@/components/admin/BrainItemExtras";

export const Route = createFileRoute("/_authenticated/admin/plan_/brain")({
  staticData: { sitemap: false },
  validateSearch: (
    s,
  ): { q?: string; mode?: string; page?: number; id?: string; kind?: string } => ({
    q: typeof s["q"] === "string" ? s["q"] : undefined,
    mode: typeof s["mode"] === "string" ? s["mode"] : undefined,
    page: typeof s["page"] === "number" ? s["page"] : undefined,
    id: typeof s["id"] === "string" ? s["id"] : undefined,
    kind: typeof s["kind"] === "string" ? s["kind"] : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Conversation brain — Seeds admin" },
      {
        name: "description",
        content: "Private meeting cabinet, strategy improvements and evidence-backed follow-ups.",
      },
      { name: "robots", content: "noindex,nofollow" },
      { property: "og:title", content: "Conversation brain — Seeds admin" },
      { property: "og:description", content: "Private conversation cabinet for the Seeds team." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: BrainPage,
});
const box = "rounded-xl border border-border bg-surface p-5";
const input = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm";
const kinds = [
  ["all", "Everything"],
  ["task", "Follow-ups"],
  ["improvement", "Plan improvements"],
  ["idea", "Ideas"],
  ["decision", "Discussion decisions"],
  ["question", "Needs clarity"],
  ["risk", "Risks"],
] as const;
function BrainPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const client = useQueryClient();
  const [draft, setDraft] = useState(search.q ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [phase, setPhase] = useState("");
  const fileFn = useServerFn(fileBrainConversation);
  const analyzeFn = ({ data }: { data: { id: string } }) => streamBrainAnalysis(data.id, setPhase);
  const searchFn = useServerFn(searchBrainConversations);
  const detailFn = useServerFn(getBrainConversation);
  const originalFn = useServerFn(readBrainOriginal);
  const reviewFn = useServerFn(reviewBrainItem);
  const actFn = useServerFn(actOnBrainItem);
  const planQueueFn = useServerFn(getBrainPlanQueue);
  const planQueue = useQuery({ queryKey: ["brain-plan-queue"], queryFn: () => planQueueFn() });
  const page = Math.max(0, Math.min(500, search.page ?? 0));
  const meaning = search.mode !== "exact";
  const id = search.id && /^[0-9a-f-]{36}$/i.test(search.id) ? search.id : undefined;
  const list = useQuery({
    queryKey: ["brain-list", search.q ?? "", meaning, page],
    queryFn: () => searchFn({ data: { q: (search.q ?? "").slice(0, 300), meaning, page } }),
    retry: false,
  });
  const detail = useQuery({
    queryKey: ["brain-detail", id],
    queryFn: () => detailFn({ data: { id: id! } }),
    enabled: !!id,
    retry: false,
    refetchInterval: (q) => (q.state.data?.conversation?.status === "processing" ? 5000 : false),
  });
  const original = useMutation({
    mutationFn: ({ data }: { data: { id: string } }) => originalFn({ data }),
  });
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["brain-list"] });
    void client.invalidateQueries({ queryKey: ["brain-detail"] });
    void client.invalidateQueries({ queryKey: ["brain-plan-queue"] });
  };
  const upload = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("Choose your meeting notes first.");
      const isPdf = /\.pdf$/i.test(file.name);
      let text: string;
      if (isPdf) {
        if (file.size > MAX_BRAIN_PDF_BYTES) throw new Error("Use a PDF under 15 MB.");
        setPhase("Reading the text out of your PDF…");
        const { extractText, getDocumentProxy } = await import("unpdf");
        const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
        const out = await extractText(pdf, { mergePages: false });
        text = (out.text as string[])
          .map((t, i) => `## Page ${i + 1}\n\n${t.trim()}`)
          .join("\n\n")
          .trim();
        if (text.replace(/## Page \d+/g, "").trim().length < 20)
          throw new Error(
            "This PDF has no readable text (it may be a scan). Export it as text instead.",
          );
      } else {
        if (file.size > MAX_BRAIN_BYTES) throw new Error("Use a text file under 600 KB.");
        text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      }
      validBrainText(text);
      const data = brainUpload.parse({
        filename: file.name,
        title: title.trim() || file.name.replace(/\.(md|txt|pdf)$/i, ""),
        text,
      });
      setPhase("Filing your original…");
      const saved = await fileFn({ data });
      setNote(
        saved.duplicate ? "This file is already in the cabinet." : "Your original is safely filed.",
      );
      await navigate({ search: (prev) => ({ ...prev, id: saved.id }) });
      refresh();
      if (!saved.duplicate) {
        setPhase("Reading the conversation, finding evidence and indexing…");
        await analyzeFn({ data: { id: saved.id } });
      }
      return saved;
    },
    onSuccess: () => {
      setPhase("");
      setFile(null);
      refresh();
    },
    onError: () => {
      setPhase("");
      refresh();
    },
  });
  const analyze = useMutation({
    mutationFn: analyzeFn,
    onSuccess: () => {
      setPhase("");
      refresh();
    },
    onError: () => {
      setPhase("");
      refresh();
    },
  });
  const review = useMutation({ mutationFn: reviewFn, onSuccess: refresh });
  const d = detail.data;
  const activeKind = search.kind ?? "all";
  const act = useMutation({ mutationFn: actFn, onSuccess: refresh });
  const live = (d?.items ?? []).filter((i) => !i.archived_at);
  const archived = (d?.items ?? []).filter((i) => i.archived_at);
  const items =
    activeKind === "archived"
      ? archived
      : live.filter((i) => activeKind === "all" || i.kind === activeKind);
  const waiting = (planQueue.data ?? []).filter((p) => !p.includedAt);
  return (
    <div className="space-y-6">
      <Link
        to="/admin/plan"
        className="inline-flex items-center gap-2 text-sm text-muted-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        Business plan
      </Link>
      <header className="flex items-start gap-4">
        <span className="rounded-xl bg-primary/10 p-3 text-primary">
          <Brain className="h-7 w-7" />
        </span>
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            The Seeds file cabinet
          </p>
          <h1 className="mt-1 text-3xl font-bold">Conversation brain</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Turn what we talk about into what we do next. Original conversations, useful ideas and
            follow-ups — with the evidence attached.
          </p>
        </div>
      </header>
      <section className="rounded-2xl border border-primary/30 bg-primary/5 p-5">
        <h2 className="font-semibold">For the business plan</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Items you send here wait for the next plan update. Ask in chat to “add the Brain’s plan
          list to the business plan” and each one is worked in, then marked included. Nothing
          changes the plan on its own.
        </p>
        {waiting.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">Nothing waiting right now.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {waiting.map((p) => (
              <li key={p.id} className="text-sm">
                <Link
                  to="/admin/plan/brain"
                  search={{ id: p.conversationId }}
                  className="font-medium hover:underline"
                >
                  {p.title}
                </Link>
                <span className="text-muted-foreground">
                  {" "}
                  · {p.kind} · {p.conversationTitle}
                </span>
                {p.note ? <p className="text-xs text-muted-foreground">Note: {p.note}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 text-sm">
        Private to unlocked Seeds admins. AI suggestions are drafts, not verified facts. Accepting
        an item records your review only; it never changes the business plan, prices or trading
        rules.
      </div>
      <section className={box} aria-label="Upload a conversation">
        <div className="flex items-center gap-2">
          <Upload className="h-5 w-5 text-primary" />
          <h2 className="font-semibold">Add a conversation</h2>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          PDF, Markdown or plain text (.pdf / .md / .txt). Text files up to 600 KB, PDFs up to 15
          MB, and 150,000 characters of text. From a PDF we keep the text it contains; scanned pages
          without text can’t be read. Export your meeting transcript as text. Notes go to Lovable AI
          for analysis and meaning search; don’t upload passwords, wallet keys or recovery phrases.
        </p>
        <div className="mt-4 grid gap-3 md:grid-cols-[1fr_1fr_auto]">
          <label className="text-sm">
            Meeting title
            <input
              className={`${input} mt-1`}
              value={title}
              maxLength={150}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Optional — we’ll suggest a title"
            />
          </label>
          <label className="min-w-0 text-sm">
            Meeting notes
            <input
              type="file"
              accept=".pdf,.md,.txt,application/pdf,text/plain,text/markdown"
              className={`${input} mt-1`}
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setNote("");
              }}
            />
          </label>
          <Button
            className="self-end"
            disabled={!file || upload.isPending}
            onClick={() => upload.mutate()}
          >
            {upload.isPending ? "Working…" : "File & analyze"}
          </Button>
        </div>
        {phase ? (
          <p role="status" className="mt-3 text-sm text-primary">
            {phase} Keep this page open until finished.
          </p>
        ) : note ? (
          <p role="status" className="mt-3 text-sm">
            {note}
          </p>
        ) : null}
        {upload.error ? (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {upload.error instanceof Error ? upload.error.message : "Could not process this file."}
          </p>
        ) : null}
      </section>
      <div className="grid items-start gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
        <section className={`${box} space-y-4`} aria-label="Conversation cabinet">
          <h2 className="flex items-center gap-2 font-semibold">
            <FileText className="h-5 w-5" />
            Conversation cabinet
          </h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void navigate({
                search: (prev) => ({ ...prev, q: draft.trim() || undefined, page: 0 }),
              });
            }}
            className="space-y-2"
          >
            <label className="block text-sm">
              Search conversations
              <input
                className={`${input} mt-1`}
                value={draft}
                maxLength={300}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="What did we say about partnerships?"
              />
            </label>
            <div className="flex gap-2">
              <label className="flex-1">
                <span className="sr-only">Search method</span>
                <select
                  aria-label="Search method"
                  className={input}
                  value={meaning ? "meaning" : "exact"}
                  onChange={(e) =>
                    void navigate({
                      search: (prev) => ({ ...prev, mode: e.target.value, page: 0 }),
                    })
                  }
                >
                  <option value="meaning">By meaning</option>
                  <option value="exact">Exact words</option>
                </select>
              </label>
              <Button type="submit" variant="outline" aria-label="Search">
                <Search className="h-4 w-4" />
              </Button>
            </div>
          </form>
          {list.isFetching ? (
            <p role="status" className="text-sm text-muted-foreground">
              Searching the cabinet…
            </p>
          ) : null}
          {list.error ? (
            <p role="alert" className="text-sm text-destructive">
              {list.error instanceof Error ? list.error.message : "Search failed."}
            </p>
          ) : null}
          <div className="space-y-2">
            {list.data?.rows.map((row) => (
              <button
                key={row.id}
                onClick={() => {
                  original.reset();
                  void navigate({ search: (prev) => ({ ...prev, id: row.id, kind: undefined }) });
                }}
                className={`w-full rounded-lg border p-3 text-left ${id === row.id ? "border-primary bg-primary/5" : "border-border hover:bg-muted/40"}`}
              >
                <span className="block text-xs text-muted-foreground">
                  {new Date(row.created_at).toLocaleDateString("en-US")} ·{" "}
                  {row.status.replace("_", " ")}
                </span>
                <span className="mt-1 block font-semibold">{row.title}</span>
                <span className="mt-1 line-clamp-3 block text-xs text-muted-foreground">
                  {row.excerpt || row.summary || row.filename}
                </span>
              </button>
            ))}
          </div>
          {!list.isPending && !list.error && list.data?.rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No conversations found. Upload notes or try another search.
            </p>
          ) : null}
          <div className="flex justify-between">
            <Button
              variant="ghost"
              disabled={page === 0}
              onClick={() => void navigate({ search: (prev) => ({ ...prev, page: page - 1 }) })}
            >
              Previous
            </Button>
            <Button
              variant="ghost"
              disabled={(list.data?.rows.length ?? 0) < 20}
              onClick={() => void navigate({ search: (prev) => ({ ...prev, page: page + 1 }) })}
            >
              Next
            </Button>
          </div>
        </section>
        <section className="min-w-0 space-y-5" aria-label="Conversation analysis">
          {!id ? (
            <div className={`${box} py-14 text-center`}>
              <Lightbulb className="mx-auto h-8 w-8 text-primary" />
              <h2 className="mt-3 text-xl font-semibold">
                A good conversation shouldn’t disappear
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
                Choose a meeting to see its follow-ups, plan improvements, opportunities and
                unanswered questions.
              </p>
            </div>
          ) : detail.isPending ? (
            <p role="status">Opening the conversation…</p>
          ) : detail.error ? (
            <p role="alert" className="text-destructive">
              Could not open this conversation.
            </p>
          ) : d?.conversation ? (
            <>
              <div className={box}>
                <p className="text-xs uppercase tracking-widest text-muted-foreground">
                  {d.conversation.meeting_date || "Meeting date not recorded"} ·{" "}
                  {d.conversation.status.replace("_", " ")}
                </p>
                <h2 className="mt-2 text-2xl font-bold">{d.conversation.title}</h2>
                <p className="mt-2 text-sm text-muted-foreground">
                  {d.conversation.participants.join(" · ")}
                </p>
                <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed">
                  {d.conversation.summary || "Original filed. Analysis is not complete yet."}
                </p>
                {d.conversation.error_note ? (
                  <p className="mt-3 flex gap-2 text-sm text-destructive">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    {d.conversation.error_note}
                  </p>
                ) : null}
                {d.conversation.status === "uploaded" ? (
                  <Button
                    className="mt-4"
                    disabled={analyze.isPending}
                    onClick={() => analyze.mutate({ data: { id: d.conversation!.id } })}
                  >
                    Analyze filed conversation
                  </Button>
                ) : null}
                <Button
                  variant="outline"
                  className="mt-4"
                  disabled={original.isPending}
                  onClick={() => original.mutate({ data: { id: d.conversation!.id } })}
                >
                  Read original transcript
                </Button>
                {original.error ? (
                  <p role="alert" className="mt-2 text-destructive">
                    Could not open the original.
                  </p>
                ) : null}
                {analyze.error ? (
                  <p role="alert" className="mt-2 text-destructive">
                    {analyze.error instanceof Error ? analyze.error.message : "Analysis failed."}
                  </p>
                ) : null}
                {original.data && original.variables?.data.id === id ? (
                  <details open className="mt-4">
                    <summary className="cursor-pointer text-sm font-semibold">
                      Original file: {d.conversation.filename}
                    </summary>
                    <pre className="mt-3 max-h-96 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-muted/40 p-4 text-xs">
                      {original.data.text}
                    </pre>
                  </details>
                ) : null}
              </div>
              <div className="grid grid-cols-3 gap-3">
                {[
                  ["task", "Follow-ups"],
                  ["improvement", "Plan improvements"],
                  ["question", "Needs clarity"],
                ].map(([kind, label]) => (
                  <div
                    key={String(kind)}
                    className="rounded-xl border border-border bg-surface p-3"
                  >
                    <p className="text-2xl font-bold text-primary">
                      {d.items.filter((i) => i.kind === kind).length}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">{String(label)}</p>
                  </div>
                ))}
              </div>
              <nav aria-label="Analysis categories" className="flex flex-wrap gap-2">
                {kinds.map(([kind, label]) => (
                  <Button
                    key={kind}
                    variant={activeKind === kind ? "secondary" : "ghost"}
                    size="sm"
                    onClick={() =>
                      void navigate({
                        search: (prev) => ({ ...prev, kind: kind === "all" ? undefined : kind }),
                      })
                    }
                  >
                    {label} (
                    {kind === "all" ? live.length : live.filter((i) => i.kind === kind).length})
                  </Button>
                ))}
                <Button
                  variant={activeKind === "archived" ? "secondary" : "ghost"}
                  size="sm"
                  onClick={() =>
                    void navigate({ search: (prev) => ({ ...prev, kind: "archived" }) })
                  }
                >
                  Archive ({archived.length})
                </Button>
              </nav>
              {act.error ? (
                <p role="alert" className="text-sm text-destructive">
                  Could not save that change. Try again.
                </p>
              ) : null}
              {review.error ? (
                <p role="alert" className="text-sm text-destructive">
                  Could not save the review. Try again.
                </p>
              ) : null}
              {items.map((item) => (
                <article key={item.id} className={box}>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-full bg-primary/10 px-2 py-1 text-primary">
                      {item.kind}
                    </span>
                    <span className="text-muted-foreground">
                      {item.priority} priority · {item.owner}
                    </span>
                    <span className="ml-auto font-semibold">{item.status}</span>
                  </div>
                  <h3 className="mt-3 text-lg font-semibold">{item.title}</h3>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{item.detail}</p>
                  <details className="mt-4 rounded-lg border border-border bg-muted/30 p-3">
                    <summary className="cursor-pointer text-xs font-semibold">
                      Source evidence · {item.source_ref}
                    </summary>
                    <blockquote className="mt-2 whitespace-pre-wrap text-sm italic text-muted-foreground">
                      “{item.evidence}”
                    </blockquote>
                  </details>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {item.status === "suggested" ? (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={review.isPending}
                          onClick={() =>
                            review.mutate({ data: { id: item.id, status: "accepted" } })
                          }
                        >
                          <CheckCircle2 className="mr-1 h-3 w-3" />
                          Accept for follow-up
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={review.isPending}
                          onClick={() =>
                            review.mutate({ data: { id: item.id, status: "dismissed" } })
                          }
                        >
                          Dismiss
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={review.isPending || item.status === "done"}
                          onClick={() => review.mutate({ data: { id: item.id, status: "done" } })}
                        >
                          Mark done
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={review.isPending}
                          onClick={() =>
                            review.mutate({ data: { id: item.id, status: "suggested" } })
                          }
                        >
                          Return to review
                        </Button>
                      </>
                    )}
                  </div>
                  <BrainItemExtras item={item} act={act.mutate} busy={act.isPending} />
                </article>
              ))}
              {items.length === 0 ? (
                <p className="text-sm text-muted-foreground">No items in this category yet.</p>
              ) : null}
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}
