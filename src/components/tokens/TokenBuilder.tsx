import { useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowRight, Check, CheckCircle2, Coins, ImagePlus, Layers3, Loader2, LockKeyhole, RefreshCw, ShieldCheck, Sparkles, Upload, X } from "lucide-react";
import { useSession } from "@/hooks/use-session";
import { advanceMyTokenLaunch, cancelMyTokenLaunch, createTokenLaunch, getTokenStudio, uploadTokenIcon } from "@/lib/tokens/launch.functions";
import { tokenTermsProblem, type TokenKind, type TokenTermsInput } from "@/lib/tokens/rules";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const initialForm: TokenTermsInput = {
  kind: "fixed", name: "", category: "", subcategory: "", url: "", notes: "", iconUrl: "",
  divisible: true, initialSupply: "1000000",
};

type Studio = Awaited<ReturnType<typeof getTokenStudio>>;
type Launch = Studio["launches"][number];

function TokenPreview({ form }: { form: TokenTermsInput }) {
  const initials = (form.name.trim() || "Your token").split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  return (
    <div className="relative overflow-hidden rounded-3xl border border-primary/25 bg-studio p-6 text-studio-foreground shadow-xl sm:p-7">
      <div aria-hidden className="absolute -right-20 -top-24 size-72 rounded-full border-2 border-action/15" />
      <div aria-hidden className="absolute -right-10 -top-14 size-52 rounded-full border-2 border-action/10" />
      <p className="relative font-mono text-[10px] uppercase tracking-[0.24em] text-studio-muted">Live preview</p>
      <div className="relative mt-8 flex items-start gap-4">
        {form.iconUrl ? (
          <img src={form.iconUrl} alt="" width={64} height={64} decoding="async" className="size-16 shrink-0 rounded-2xl border border-studio-foreground/15 bg-studio-foreground/5 object-cover" />
        ) : (
          <div className="flex size-16 shrink-0 items-center justify-center rounded-2xl border border-action/30 bg-action/10 font-display text-xl font-bold text-action">{initials}</div>
        )}
        <div className="min-w-0">
          <h2 className="break-words font-display text-2xl font-semibold tracking-tight text-studio-foreground">{form.name.trim() || "Your token name"}</h2>
          <p className="mt-1 text-sm text-studio-muted">{form.category.trim() || "Your category"}{form.subcategory.trim() ? ` / ${form.subcategory.trim()}` : ""}</p>
        </div>
      </div>
      <div className="relative mt-8 grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-studio-foreground/10 bg-studio-foreground/5 p-4">
          <p className="font-mono text-[10px] uppercase tracking-wider text-studio-muted">Supply</p>
          <p className="num mt-2 truncate text-lg font-semibold text-studio-foreground">{form.kind === "managed" ? "Starts at 0" : (form.initialSupply || "0")}</p>
        </div>
        <div className="rounded-xl border border-studio-foreground/10 bg-studio-foreground/5 p-4">
          <p className="font-mono text-[10px] uppercase tracking-wider text-studio-muted">Units</p>
          <p className="mt-2 text-lg font-semibold text-studio-foreground">{form.divisible ? "8 decimals" : "Whole units"}</p>
        </div>
      </div>
      <div className="relative mt-4 flex flex-wrap gap-2">
        <span className="rounded-full border border-action/25 bg-action/10 px-3 py-1 text-xs text-action">{form.kind === "fixed" ? "Fixed supply" : "Managed supply"}</span>
        <span className="rounded-full border border-studio-foreground/10 px-3 py-1 text-xs text-studio-muted">Omni Layer</span>
        <span className="rounded-full border border-studio-foreground/10 px-3 py-1 text-xs text-studio-muted">TEXITcoin</span>
      </div>
      {form.notes.trim() && <p className="relative mt-6 line-clamp-3 text-sm leading-6 text-studio-muted">{form.notes.trim()}</p>}
    </div>
  );
}

function statusCopy(launch: Launch) {
  if (launch.status === "awaiting_approval") return { title: "Waiting for your approval", detail: "Approve the exact token terms in Telegram or with your Seeds PIN." };
  if (launch.status === "signing") return { title: "Preparing your launch", detail: "The approved transaction is being checked and signed." };
  if (launch.status === "sent") return { title: "Waiting for the first block", detail: "The launch is broadcast. Omni assigns its property id after confirmation." };
  if (launch.status === "confirmed") return { title: `Live · Property #${launch.propertyId}`, detail: "Your token is recorded on Omni Layer." };
  if (launch.status === "declined") return { title: "Declined", detail: "Nothing was signed." };
  if (launch.status === "cancelled") return { title: "Cancelled", detail: "Nothing was signed." };
  if (launch.status === "expired") return { title: "Approval expired", detail: "Nothing was signed. You can start a fresh launch." };
  return { title: "Launch stopped", detail: launch.error || "Review the message and try again." };
}

function LaunchCard({ launch, onChanged }: { launch: Launch; onChanged: (studio: Studio) => void }) {
  const advance = useServerFn(advanceMyTokenLaunch);
  const cancel = useServerFn(cancelMyTokenLaunch);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const copy = statusCopy(launch);
  const active = ["awaiting_approval", "signing", "sent"].includes(launch.status);
  async function run(fn: typeof advance) {
    setBusy(true);
    try { setActionError(""); onChanged(await fn({ data: { id: launch.id } })); } catch (error) { setActionError(error instanceof Error ? error.message : String(error)); } finally { setBusy(false); }
  }
  return (
    <article className="rounded-2xl border border-border bg-card p-5">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {launch.status === "confirmed" ? <CheckCircle2 className="size-5 text-primary" /> : <Coins className="size-5 text-primary" />}
            <h3 className="truncate font-semibold text-foreground">{launch.name}</h3>
            <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] uppercase text-muted-foreground">{launch.kind}</span>
          </div>
          <p className="mt-3 text-sm font-medium text-foreground">{copy.title}</p>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">{copy.detail}</p>
          {launch.error && launch.status !== "failed" && <p className="mt-2 text-sm text-warn">{launch.error}</p>}
          {actionError && <p className="mt-2 text-sm text-destructive">{actionError}</p>}
          {launch.txid && <a href={`https://mempool.texitcoin.org/tx/${launch.txid}`} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline">View transaction <ArrowRight className="size-3.5" /></a>}
        </div>
        {active && (
          <div className="flex shrink-0 flex-col gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void run(advance)}>
              <RefreshCw className={busy ? "animate-spin" : ""} /> Check now
            </Button>
            {launch.status === "awaiting_approval" && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void run(cancel)}><X /> Cancel</Button>}
          </div>
        )}
      </div>
    </article>
  );
}

export function TokenBuilder() {
  const { user, loading: sessionLoading } = useSession();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<TokenTermsInput>(initialForm);
  const [reviewOpen, setReviewOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const create = useServerFn(createTokenLaunch);
  const upload = useServerFn(uploadTokenIcon);
  const studioQuery = useQuery({ queryKey: ["token-studio"], queryFn: () => getTokenStudio(), enabled: Boolean(user) });
  const studio = studioQuery.data;
  const problem = useMemo(() => tokenTermsProblem(form), [form]);
  const openLaunch = studio?.launches.find((launch) => ["awaiting_approval", "signing", "sent"].includes(launch.status));

  const createMutation = useMutation({
    mutationFn: create,
    onSuccess: () => {
      setReviewOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["token-studio"] });
    },
  });
  const uploadMutation = useMutation({
    mutationFn: upload,
    onSuccess: (result) => setForm((current) => ({ ...current, iconUrl: result.url })),
  });

  function set<K extends keyof TokenTermsInput>(key: K, value: TokenTermsInput[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  const canLaunch = Boolean(user && studio?.launchOpen && studio.linked && studio.approvalReady && !openLaunch && !problem);

  return (
    <div className="mx-auto max-w-7xl px-5 pb-20 pt-10 lg:pt-16">
      <section className="grid items-end gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.24em] text-primary">Seeds Token Studio · Omni on TEXITcoin</p>
          <h1 className="mt-4 max-w-3xl font-display text-4xl font-bold leading-[1.06] tracking-[-0.03em] text-foreground sm:text-6xl">From first detail to first block.</h1>
          <p className="mt-6 max-w-2xl text-lg leading-8 text-muted-foreground">Create a real Omni token from your own TXC pocket. Choose the supply, add its story, approve the exact terms, and watch it launch.</p>
        </div>
        <div className="grid grid-cols-3 gap-3 lg:grid-cols-1">
          {[["01", "Design"], ["02", "Approve"], ["03", "Launch"]].map(([number, label]) => (
            <div key={number} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 lg:p-4">
              <span className="font-mono text-xs text-primary">{number}</span><span className="text-sm font-semibold text-foreground">{label}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-12 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_420px]">
        <div className="rounded-3xl border border-border bg-card p-5 sm:p-8">
          <div className="flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><Layers3 className="size-5" /></span>
            <div><h2 className="font-display text-2xl font-semibold text-foreground">Design your token</h2><p className="text-sm text-muted-foreground">These details become its permanent Omni issuance.</p></div>
          </div>

          <div className="mt-8 grid gap-3 sm:grid-cols-2">
            {(["fixed", "managed"] as TokenKind[]).map((kind) => (
              <button key={kind} type="button" onClick={() => set("kind", kind)} className={`rounded-2xl border p-5 text-left transition-colors ${form.kind === kind ? "border-primary bg-primary/5" : "border-border hover:bg-accent/50"}`}>
                <div className="flex items-center justify-between"><span className="font-semibold text-foreground">{kind === "fixed" ? "Fixed supply" : "Managed supply"}</span>{form.kind === kind && <Check className="size-4 text-primary" />}</div>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">{kind === "fixed" ? "Create the full supply now. No more can be minted later." : "Start at zero. The issuer can mint more later."}</p>
              </button>
            ))}
          </div>

          <div className="mt-6 grid gap-5 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2"><Label htmlFor="token-name">Token name</Label><Input id="token-name" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Community Credits" maxLength={80} /></div>
            <div className="space-y-2"><Label htmlFor="token-category">Category</Label><Input id="token-category" value={form.category} onChange={(e) => set("category", e.target.value)} placeholder="Rewards" maxLength={80} /></div>
            <div className="space-y-2"><Label htmlFor="token-subcategory">Subcategory <span className="font-normal text-muted-foreground">(optional)</span></Label><Input id="token-subcategory" value={form.subcategory} onChange={(e) => set("subcategory", e.target.value)} placeholder="Membership" maxLength={80} /></div>
            <div className="space-y-2 sm:col-span-2"><Label htmlFor="token-url">Project website <span className="font-normal text-muted-foreground">(optional)</span></Label><Input id="token-url" type="url" value={form.url} onChange={(e) => set("url", e.target.value)} placeholder="https://yourproject.org" maxLength={255} /></div>
            {form.kind === "fixed" && <div className="space-y-2 sm:col-span-2"><Label htmlFor="token-supply">Initial supply</Label><Input id="token-supply" inputMode="decimal" className="num" value={form.initialSupply} onChange={(e) => set("initialSupply", e.target.value)} placeholder="1000000" /><p className="text-xs text-muted-foreground">This exact amount is created for your issuer pocket.</p></div>}
          </div>

          <div className="mt-6 flex items-center justify-between gap-4 rounded-xl border border-border p-4">
            <div><Label htmlFor="token-divisible">Divisible tokens</Label><p className="mt-1 text-xs text-muted-foreground">{form.divisible ? "Up to 8 decimal places." : "Whole tokens only."}</p></div>
            <button id="token-divisible" type="button" role="switch" aria-checked={form.divisible} onClick={() => set("divisible", !form.divisible)} className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${form.divisible ? "bg-action" : "bg-muted"}`}><span className={`absolute top-1 size-5 rounded-full bg-background transition-all ${form.divisible ? "left-6" : "left-1"}`} /></button>
          </div>

          <div className="mt-6 space-y-2"><Label htmlFor="token-notes">Short description <span className="font-normal text-muted-foreground">(optional)</span></Label><Textarea id="token-notes" value={form.notes} onChange={(e) => set("notes", e.target.value)} placeholder="What is this token for?" rows={3} maxLength={300} /><p className="text-xs text-muted-foreground">Notes and icon address together must fit within Omni's 255-byte data field.</p></div>

          <div className="mt-6 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div className="space-y-2"><Label htmlFor="token-icon">Icon address <span className="font-normal text-muted-foreground">(optional)</span></Label><Input id="token-icon" type="url" value={form.iconUrl} onChange={(e) => set("iconUrl", e.target.value)} placeholder="https://…/icon.png" maxLength={255} /></div>
            <div className="flex items-end"><input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(event) => { const file = event.target.files?.[0]; if (file) { const body = new FormData(); body.append("file", file); uploadMutation.mutate({ data: body }); } event.target.value = ""; }} /><Button type="button" variant="outline" disabled={uploadMutation.isPending} onClick={() => fileRef.current?.click()}>{uploadMutation.isPending ? <Loader2 className="animate-spin" /> : <Upload />} Upload icon</Button></div>
          </div>
          {uploadMutation.error && <p className="mt-3 text-sm text-destructive">{uploadMutation.error.message}</p>}

          {problem && <p className="mt-6 rounded-xl border border-warn/30 bg-warn/5 p-3 text-sm text-warn">{problem}</p>}
          {createMutation.error && <p className="mt-6 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{createMutation.error.message}</p>}

          {!sessionLoading && !user && <div className="mt-6 rounded-xl border border-border bg-background p-4"><p className="text-sm font-semibold text-foreground">Sign in to launch from your own pocket.</p><Button asChild className="mt-3"><Link to="/auth" search={{ redirect: "/tokens" }}>Sign in to continue <ArrowRight /></Link></Button></div>}
          {user && studio && !studio.launchOpen && <p className="mt-6 rounded-xl border border-border bg-background p-4 text-sm text-muted-foreground">Token launching isn't open to all members right now. You can design and preview your token now.</p>}
          {user && studio?.launchOpen && !studio.linked && <div className="mt-6 rounded-xl border border-border bg-background p-4"><p className="text-sm text-muted-foreground">Connect an instant-access TXC trading pocket first. No private key or seed phrase is entered here.</p><Button asChild variant="outline" className="mt-3"><Link to="/account">Open your account</Link></Button></div>}
          {user && studio?.launchOpen && studio.linked && !studio.approvalReady && <div className="mt-6 rounded-xl border border-border bg-background p-4"><p className="text-sm text-muted-foreground">Connect Telegram or set up your Seeds approval PIN before launching.</p><Button asChild variant="outline" className="mt-3"><Link to="/account/security">Set up approvals</Link></Button></div>}
          {openLaunch && <p className="mt-6 rounded-xl border border-border bg-background p-4 text-sm text-muted-foreground">Your current launch, <strong className="text-foreground">{openLaunch.name}</strong>, needs to finish or be cancelled before you start another.</p>}

          <Button size="lg" className="mt-8 w-full sm:w-auto" disabled={!canLaunch || createMutation.isPending} onClick={() => setReviewOpen(true)}>Review token launch <ArrowRight /></Button>
        </div>

        <div className="space-y-5 lg:sticky lg:top-24">
          <TokenPreview form={form} />
          <div className="rounded-2xl border border-border bg-card p-5">
            <div className="flex gap-3"><ShieldCheck className="mt-0.5 size-5 shrink-0 text-primary" /><div><h3 className="font-semibold text-foreground">Your pocket stays yours</h3><p className="mt-1 text-sm leading-6 text-muted-foreground">No key is typed into this page. Your usual owner approval is required before Seeds signs.</p></div></div>
            <div className="mt-4 flex gap-3"><Coins className="mt-0.5 size-5 shrink-0 text-primary" /><div><h3 className="font-semibold text-foreground">Network cost only</h3><p className="mt-1 text-sm leading-6 text-muted-foreground">The launch adds no separate Seeds charge. The TXC network fee is capped at 0.01 TXC.</p></div></div>
          </div>
        </div>
      </section>

      {user && studio && studio.launches.length > 0 && <section className="mt-14" aria-labelledby="launch-history"><div className="flex items-end justify-between gap-4"><div><p className="font-mono text-[11px] uppercase tracking-[0.2em] text-primary">Your launches</p><h2 id="launch-history" className="mt-2 font-display text-3xl tracking-tight text-foreground">From approval to on-chain.</h2></div><Button variant="outline" size="sm" onClick={() => void studioQuery.refetch()}><RefreshCw /> Refresh</Button></div><div className="mt-6 grid gap-4 lg:grid-cols-2">{studio.launches.map((launch) => <LaunchCard key={launch.id} launch={launch} onChanged={(next) => queryClient.setQueryData(["token-studio"], next)} />)}</div></section>}

      <section className="mt-16 grid gap-4 sm:grid-cols-3">
        {[{ icon: Sparkles, title: "Native to Omni", body: "A real property on the TEXITcoin Omni Layer, not a database-only token." }, { icon: LockKeyhole, title: "Exact-term approval", body: "Name, supply, units, metadata and issuer are checked again before signing." }, { icon: CheckCircle2, title: "Visible at every step", body: "Approval, transaction and confirmed property id stay together in your launch history." }].map(({ icon: Icon, title, body }) => <div key={title} className="rounded-2xl border border-border p-5"><Icon className="size-5 text-primary" /><h3 className="mt-3 font-semibold text-foreground">{title}</h3><p className="mt-2 text-sm leading-6 text-muted-foreground">{body}</p></div>)}
      </section>

      <Dialog open={reviewOpen} onOpenChange={setReviewOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader><DialogTitle>Review your token launch</DialogTitle><DialogDescription>These exact terms are sent for your owner approval. Nothing is signed yet.</DialogDescription></DialogHeader>
          <dl className="grid gap-3 rounded-2xl border border-border bg-card p-5 text-sm sm:grid-cols-2">
            <div className="sm:col-span-2"><dt className="text-muted-foreground">Name</dt><dd className="mt-1 break-words font-semibold text-foreground">{form.name}</dd></div>
            <div><dt className="text-muted-foreground">Supply type</dt><dd className="mt-1 capitalize text-foreground">{form.kind}</dd></div>
            <div><dt className="text-muted-foreground">Units</dt><dd className="mt-1 text-foreground">{form.divisible ? "8 decimals" : "Whole units"}</dd></div>
            <div><dt className="text-muted-foreground">Initial supply</dt><dd className="num mt-1 text-foreground">{form.kind === "fixed" ? form.initialSupply : "0"}</dd></div>
            <div><dt className="text-muted-foreground">Network fee</dt><dd className="num mt-1 text-foreground">Up to 0.01 TXC</dd></div>
            <div className="sm:col-span-2"><dt className="text-muted-foreground">Category</dt><dd className="mt-1 text-foreground">{form.category || "—"}{form.subcategory ? ` / ${form.subcategory}` : ""}</dd></div>
            {form.url && <div className="sm:col-span-2"><dt className="text-muted-foreground">Website</dt><dd className="mt-1 break-all text-foreground">{form.url}</dd></div>}
            {form.notes && <div className="sm:col-span-2"><dt className="text-muted-foreground">Description</dt><dd className="mt-1 whitespace-pre-wrap break-words text-foreground">{form.notes}</dd></div>}
            <div className="sm:col-span-2"><dt className="text-muted-foreground">Issuer</dt><dd className="mt-1 break-all font-mono text-xs text-foreground">{studio?.issuerAddress}</dd></div>
          </dl>
          <p className="text-sm leading-6 text-muted-foreground">Omni assigns the property id after the transaction confirms. Fixed supply and divisibility cannot be changed later.</p>
          {createMutation.error && <p className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{createMutation.error.message}</p>}
          <DialogFooter><Button variant="outline" onClick={() => setReviewOpen(false)}>Keep editing</Button><Button disabled={createMutation.isPending} onClick={() => createMutation.mutate({ data: form })}>{createMutation.isPending ? <Loader2 className="animate-spin" /> : <ImagePlus />} Send for my approval</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

