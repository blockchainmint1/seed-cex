import { createFileRoute, Link } from "@tanstack/react-router";
import { COPY_FAILED, copyText } from "@/lib/clipboard";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Copy, FileText, Paperclip } from "lucide-react";
import { toast } from "sonner";
import { blockTrader, reportTrader, getP2pTrade, leaveFeedback, p2pAction, resolveDispute, sendP2pMessage, uploadP2pReceipt } from "@/lib/p2p.functions";
import { GENERAL_TIPS, METHOD_TIPS, STATUS_LABEL } from "@/lib/p2p-config";
import { ShieldAlert } from "lucide-react";
import { PresenceBadge, SellerBadge } from "@/components/p2p/SellerBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { p2pErrorDetails } from "@/lib/p2p-errors";
import { P2pErrorAlert } from "@/components/p2p/P2pErrorAlert";
import { EmergencyReleaseButton } from "@/components/p2p/EmergencyReleaseButton";
import { MirrorRetryButton } from "@/components/p2p/MirrorRetryButton";

export const Route = createFileRoute("/_authenticated/p2p/trade/$id")({
  staticData: { sitemap: false },
  head: () => ({
    meta: [
      { title: "P2P Trade Room — Seeds" },
      { name: "description", content: "Payment instructions, chat and release for your Seeds peer-to-peer trade." },
      { property: "og:title", content: "P2P Trade Room — Seeds" },
      { property: "og:description", content: "Your peer-to-peer trade on Seeds." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TradeRoom,
});

function useCountdown(iso: string) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const s = Math.max(0, Math.floor((new Date(iso).getTime() - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function TradeRoom() {
  const { id } = Route.useParams();
  const qc = useQueryClient();
  const fetch = useServerFn(getP2pTrade);
  const act = useServerFn(p2pAction);
  const send = useServerFn(sendP2pMessage);
  const fb = useServerFn(leaveFeedback);
  const resolve = useServerFn(resolveDispute);
  const q = useQuery({ queryKey: ["p2p-trade", id], queryFn: () => fetch({ data: { id } }), refetchInterval: 8000 });
  const refresh = () => qc.invalidateQueries({ queryKey: ["p2p-trade", id] });
  const err = (e: unknown) => {
    const details = p2pErrorDetails(e, "trade");
    toast.error(details.title, { description: details.description });
  };
  const action = useMutation({
    mutationFn: (v: { action: "paid" | "cancel" | "release" | "dispute"; reason?: string }) => act({ data: { id, ...v } }),
    onSuccess: (r, v) => {
      if (v.action === "release") toast.success(t?.mirror ? "Check Telegram — one tap approves the exact USDC payout and maximum TSD conversion." : "Check Telegram — tap Approve to send the coins. Nothing moves until you do.");
      refresh();
    },
    onError: err,
  });
  const [msg, setMsg] = useState("");
  const chat = useMutation({ mutationFn: () => send({ data: { id, body: msg } }), onSuccess: () => { setMsg(""); refresh(); }, onError: err });
  const upload = useServerFn(uploadP2pReceipt);
  const fileRef = useRef<HTMLInputElement>(null);
  const attach = useMutation({
    mutationFn: async (file: File) => {
      if (file.size > 8 * 1024 * 1024) throw new Error("File is over 8 MB");
      const buf = new Uint8Array(await file.arrayBuffer());
      let bin = "";
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return upload({ data: { id, name: file.name, type: file.type, base64: btoa(bin), note: msg.trim() || undefined } });
    },
    onSuccess: () => { setMsg(""); toast.success("Uploaded"); refresh(); },
    onError: err,
  });
  const block = useServerFn(blockTrader);
  const report = useServerFn(reportTrader);
  const blockM = useMutation({ mutationFn: (unblock: boolean) => block({ data: { tradeId: id, unblock } }), onSuccess: () => { toast.success("Updated"); refresh(); }, onError: err });
  const reportM = useMutation({ mutationFn: (reason: string) => report({ data: { tradeId: id, reason } }), onSuccess: () => toast.success("Report sent to Seeds admins"), onError: err });
  const [comment, setComment] = useState("");
  const feedback = useMutation({ mutationFn: (positive: boolean) => fb({ data: { id, positive, comment } }), onSuccess: refresh, onError: err });
  const rule = useMutation({
    mutationFn: (x: { outcome: "refund" } | { outcome: "release"; forSeller: boolean }) => resolve({ data: x }),
    onSuccess: refresh,
    onError: err,
  });
  const t = q.data;
  const left = useCountdown(t?.expiresAt ?? new Date().toISOString());
  if (!t) return <div className="mx-auto max-w-7xl px-5 py-10 text-muted-foreground">{q.error ? <div className="max-w-lg"><P2pErrorAlert error={p2pErrorDetails(q.error, "trade")} /></div> : q.isLoading ? "Loading…" : "This trade couldn’t be found. It may have been removed, or the link is incomplete."}</div>;

  const buyer = t.role === "buyer";
  const seller = t.role === "seller";
  const ended = t.status === "released" || t.status === "cancelled";

  return (
    <div className="mx-auto grid max-w-7xl gap-6 px-5 py-10 lg:grid-cols-[1.2fr_1fr]">
      <div className="space-y-5">
        <Link to="/account/p2p/trades" className="font-mono text-xs text-muted-foreground hover:text-primary">← My P2P trades</Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-display text-3xl font-extrabold">
            {buyer ? "Buying" : seller ? "Selling" : "Reviewing"} {t.crypto} {t.asset}
          </h1>
          <span className="rounded-sm border border-primary px-2 py-1 font-mono text-xs text-primary uppercase">{STATUS_LABEL[t.status] ?? t.status}</span>
        </div>

        {t.role !== "admin" ? (
          <section className="space-y-2 rounded-sm border border-border bg-surface p-4 text-sm">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 font-display text-sm font-bold tracking-widest uppercase"><ShieldAlert className="h-4 w-4 text-primary" /> Stay safe</h2>
              <span className="font-mono text-[11px] text-muted-foreground">
                {buyer ? t.seller.handle : t.buyer}{" "}<PresenceBadge online={t.safety.counterpartyOnline} />
                {t.safety.counterpartyHme ? " · HME member" : ""}
              </span>
            </div>
            {t.safety.firstTradeTogether ? (
              <p className="rounded-sm border border-primary/40 bg-primary/5 p-2">First trade between you two. Go slow and keep everything in this chat.</p>
            ) : null}
            {seller && t.safety.buyerCompleted < 3 ? (
              <p className="rounded-sm border border-destructive/40 bg-destructive/5 p-2 text-destructive">New buyer — {t.safety.buyerCompleted} completed trades. Double-check the payment really landed before releasing.</p>
            ) : null}
            <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
              {[...(METHOD_TIPS[t.method] ?? []), ...GENERAL_TIPS].map((x) => <li key={x}>{x}</li>)}
            </ul>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button size="sm" variant="outline" disabled={blockM.isPending} onClick={() => blockM.mutate(t.safety.blocked)}>{t.safety.blocked ? "Unblock" : "Block"} this trader</Button>
              <Button size="sm" variant="outline" disabled={reportM.isPending} onClick={() => { const r = window.prompt("What happened? Seeds admins will review."); if (r && r.trim().length >= 5) reportM.mutate(r.trim()); }}>Report</Button>
            </div>
          </section>
        ) : null}

        {t.flagged ? (
          <div className="flex gap-2 rounded-sm border border-destructive bg-destructive/10 p-3 text-sm text-destructive">
            <AlertTriangle className="h-4 w-4 shrink-0" /> {t.flagged}
          </div>
        ) : null}

        {t.mirror ? (
          <section className="rounded-sm border border-primary/40 bg-primary/5 p-4 text-sm" data-testid="mirror-trade-progress">
            <b>TSD-backed USDC sale</b>
            <p className="mt-1 text-muted-foreground">{t.mirror.reserveAmount.toFixed(2)} TSD is reserved to deliver exactly {t.crypto.toFixed(2)} USDC on Ethereum. Conversion begins only after the seller confirms payment and approves once.</p>
            <p className="mt-1 text-muted-foreground">If conversion stalls, the buyer waits for USDC. No TSD substitute, cancellation or replacement payment is allowed after conversion starts. If the bridge returns the seller&apos;s TSD, Seeds restarts the conversion under the same approval.</p>
            {t.mirror.progress ? (
              <div className="mt-3 grid gap-2 font-mono text-xs sm:grid-cols-2">
                <span>Stage: <b className="text-foreground">{t.mirror.progress.stage}</b></span>
                <span>Approved conversion input: <b className="text-foreground">{t.mirror.progress.tsdIn.toFixed(2)} TSD</b></span>
                {t.mirror.progress.tsdTxid ? <span className="break-all sm:col-span-2">TSD transaction: {t.mirror.progress.tsdTxid}</span> : null}
                {t.mirror.progress.bridgeTxid ? <span className="break-all sm:col-span-2">Bridge payout: {t.mirror.progress.bridgeTxid}</span> : null}
                {t.mirror.progress.error ? <p className="sm:col-span-2 text-muted-foreground">{t.mirror.progress.error}</p> : null}
              </div>
            ) : null}
            {t.isAdmin && t.mirror.progress?.stage === "bridging" && t.mirror.progress.tsdTxid && ["paid", "disputed", "open"].includes(t.status) ? <MirrorRetryButton tradeId={id} onDone={refresh} /> : null}
          </section>
        ) : null}

        <section className="rounded-sm border border-border bg-surface p-4">
          <SellerBadge handle={t.seller.handle} stats={t.seller.stats} miner={t.seller.miner} />
          <div className="mt-4 grid grid-cols-2 gap-2 font-mono text-sm md:grid-cols-4">
            <div><div className="text-[10px] text-muted-foreground uppercase">Buyer pays</div>${t.fiat.toFixed(2)}</div>
            <div><div className="text-[10px] text-muted-foreground uppercase">Seller fee</div>${t.feeFiat.toFixed(2)} ({t.feePct}%)</div>
            <div><div className="text-[10px] text-muted-foreground uppercase">Buyer gets</div>{t.crypto} {t.asset}</div>
            <div><div className="text-[10px] text-muted-foreground uppercase">Via</div>{t.method}</div>
          </div>
        </section>

        {t.status === "open" ? (
          <section className="rounded-sm border border-primary bg-surface p-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-bold tracking-widest uppercase">Payment instructions</h2>
              <span className="font-mono text-lg text-primary">{left}</span>
            </div>
            <pre className="mt-3 whitespace-pre-wrap rounded-sm border border-border bg-background p-3 font-mono text-sm">{t.instructions}</pre>
            <div className="mt-2 flex items-center gap-2 font-mono text-xs text-muted-foreground">
              Memo / reference: <b className="text-foreground">{t.id.slice(0, 8).toUpperCase()}</b>
              <button type="button" aria-label="Copy the payment reference" title="Copy the payment reference" className="rounded-sm p-1 hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" onClick={() => { void copyText(t.id.slice(0, 8).toUpperCase()).then((ok) => (ok ? toast.success("Copied") : toast.error(COPY_FAILED))); }}><Copy className="h-3 w-3" aria-hidden /></button>
            </div>
            <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
              <li>Send exactly <b className="text-foreground">${t.fiat.toFixed(2)}</b> by {t.method} from an account in your own name.</li>
              <li>Upload a screenshot of your receipt in the chat (📎), then tap "I've paid" before the timer runs out.</li>
              <li>The seller checks their account and releases {t.asset} to your wallet.</li>
            </ol>
          </section>
        ) : null}

        <div className="flex flex-wrap gap-2">
          {buyer && t.status === "open" ? (
            <>
              <Button disabled={action.isPending || Boolean(t.flagged)} onClick={() => action.mutate({ action: "paid" })}>I've paid</Button>
              <Button variant="outline" disabled={action.isPending} onClick={() => action.mutate({ action: "cancel" })}>Cancel trade</Button>
            </>
          ) : null}
          {seller && t.status === "open" ? <Button variant="outline" disabled={action.isPending} onClick={() => action.mutate({ action: "cancel" })}>Cancel (hurts your score)</Button> : null}
          {seller && (t.status === "paid" || t.status === "open") && !(t.mirror && t.releaseRequest?.status === "used") ? (
            <Button disabled={action.isPending} onClick={() => { if (confirm(t.mirror ? `Only continue once $${t.fiat.toFixed(2)} is in your account. Approve converting up to ${t.mirror.reserveAmount.toFixed(2)} TSD and sending exactly ${t.crypto.toFixed(2)} USDC?` : `Only release once $${t.fiat.toFixed(2)} is in your account. Release ${t.crypto} ${t.asset}?`)) action.mutate({ action: "release" }); }}>
              {action.isPending
                ? "Asking Telegram…"
                : t.releaseRequest?.status === "pending"
                  ? "Ask again in Telegram"
                  : t.mirror ? "Payment received — convert & send USDC" : `Payment received — release ${t.asset}`}
            </Button>
          ) : null}
          {(t.role !== "admin") && (t.status === "paid" || (seller && t.status === "open")) ? (
            <Button variant="outline" onClick={() => { const r = prompt("What went wrong?"); if (r !== null) action.mutate({ action: "dispute", reason: r }); }}>Open dispute</Button>
          ) : null}
        </div>

        {!ended && t.releaseRequest && ["pending", "approved"].includes(t.releaseRequest.status) ? (
          <p className="rounded-sm border border-primary/40 bg-primary/5 p-3 text-sm">
            {t.releaseRequest.status === "approved"
              ? t.releaseRequest.emergency ? "Emergency release authorized by Seeds — sending now. The seller did not approve this in Telegram." : "Approved in Telegram — sending now."
              : seller
                ? `Open Telegram and tap Approve to send the coins, once the money is in your account. The button works until ${new Date(t.releaseRequest.expiresAt).toLocaleString()}; nothing moves until you tap.`
                : "The seller has a one-tap approval waiting in Telegram. Coins are sent as soon as they approve."}
          </p>
        ) : null}
        {!ended && t.releaseRequest?.status === "used" ? (
          <p className="rounded-sm border border-primary/40 bg-primary/5 p-3 text-sm">
            {t.releaseRequest.txid
              ? `Transaction ${t.releaseRequest.txid} is saved. Seeds is checking its network outcome; no second payment is allowed.`
              : "A release payment is being processed. Refresh for its outcome; no second payment is allowed."}
          </p>
        ) : null}
        {!ended && t.releaseRequest && ["declined", "expired"].includes(t.releaseRequest.status) && seller ? (
          <p className="text-sm text-muted-foreground">
            The last release request was {t.releaseRequest.status === "declined" ? "declined" : "not approved in time"}. Nothing was sent; tap release again when you're ready.
          </p>
        ) : null}
        {t.status === "released" && t.releaseTxid ? (
          <p className="break-all font-mono text-xs text-primary">Released · tx {t.releaseTxid}</p>
        ) : null}
        {t.forcedRelease ? (
          <p className="rounded-sm border border-border bg-surface p-3 text-xs text-muted-foreground">
            Emergency release authorized by <b className="text-foreground">{t.forcedRelease.admin}</b> on {new Date(t.forcedRelease.at).toLocaleString()}. A fresh authenticator code was used.
          </p>
        ) : null}
        {t.status === "disputed" ? (
          <section className="rounded-sm border border-border bg-surface p-4 text-sm">
            <b>Dispute:</b> {t.disputeReason || "no reason given"}
            <div className="mt-1 font-mono text-xs text-muted-foreground">Jury: {t.votes.release} release · {t.votes.refund} cancel</div>
            {t.isAdmin ? (
              <>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => { if (confirm("Record this release as FOR the seller. Nothing is sent yet — the seller still has to approve the send in Telegram.")) rule.mutate({ outcome: "release", forSeller: true }); }}>Rule: release for the seller</Button>
                  <Button size="sm" variant="outline" onClick={() => { if (confirm("Record this release as AGAINST the seller. Nothing is sent yet — the seller still has to approve the send in Telegram.")) rule.mutate({ outcome: "release", forSeller: false }); }}>Rule: release against the seller</Button>
                  <Button size="sm" variant="outline" disabled={Boolean(t.mirror?.started)} onClick={() => rule.mutate({ outcome: "refund" })}>Rule: cancel, seller keeps coins</Button>
                </div>
                {!t.mirror && t.emergencyRelease?.available ? <EmergencyReleaseButton tradeId={id} crypto={t.crypto} asset={t.asset} buyerAddress={t.buyerAddress} onDone={refresh} /> : null}
              </>
            ) : null}
          </section>
        ) : null}

        {ended && t.role !== "admin" ? (
          <section className="rounded-sm border border-border bg-surface p-4">
            <h2 className="font-display text-sm font-bold tracking-widest uppercase">Feedback</h2>
            {t.myFeedback ? (
              <p className="mt-2 text-sm text-muted-foreground">Thanks — you left {t.myFeedback.positive ? "👍" : "👎"} feedback.</p>
            ) : (
              <div className="mt-2 space-y-2">
                <Input placeholder="Optional comment" value={comment} onChange={(e) => setComment(e.target.value)} />
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => feedback.mutate(true)}>👍 Good trade</Button>
                  <Button size="sm" variant="outline" onClick={() => feedback.mutate(false)}>👎 Bad trade</Button>
                </div>
              </div>
            )}
          </section>
        ) : null}
        <div className="break-all font-mono text-[11px] text-muted-foreground">
          {t.outsideDelivery ? <b className="mb-1 block font-display text-xs text-foreground">Delivery to an address outside Seeds</b> : null}
          <p>Coins go to: {t.buyerAddress}</p>
          {t.outsideDelivery && t.buyerAddressConfirmedAt ? <p className="mt-1">The buyer confirmed this address belongs to them.</p> : null}
        </div>
      </div>

      <section className="flex h-[640px] flex-col rounded-sm border border-border bg-surface">
        <header className="border-b border-border px-4 py-2.5 font-display text-[11px] font-bold tracking-[0.18em] uppercase">
          Chat with {buyer ? t.seller.handle : t.buyer}
        </header>
        <div className="flex-1 space-y-2 overflow-y-auto p-4">
          {t.messages.map((m) => (
            <div key={m.id} className={m.system ? "text-center font-mono text-[11px] text-muted-foreground" : m.mine ? "text-right" : ""}>
              {m.system ? m.body : (
                <span className={`inline-block max-w-[85%] rounded-sm px-3 py-2 text-left text-sm ${m.mine ? "bg-primary text-primary-foreground" : "bg-background"}`}>
                  <span className="block font-mono text-[10px] opacity-70">{m.who}</span>{m.body}
                  {m.file?.url ? (
                    m.file.image ? (
                      <a href={m.file.url} target="_blank" rel="noreferrer" className="mt-2 block"><img src={m.file.url} alt={m.file.name} className="max-h-56 rounded-sm border border-border" /></a>
                    ) : (
                      <a href={m.file.url} target="_blank" rel="noreferrer" className="mt-2 flex items-center gap-1 underline"><FileText className="h-3.5 w-3.5" />{m.file.name}</a>
                    )
                  ) : null}
                </span>
              )}
            </div>
          ))}
        </div>
        {!ended && t.quickReplies.length ? (
          <div className="flex flex-wrap gap-1 border-t border-border px-3 pt-3">
            {t.quickReplies.map((r) => (
              <button key={r} type="button" onClick={() => setMsg(r)} className="rounded-sm border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground">{r}</button>
            ))}
          </div>
        ) : null}
        {!ended ? (
          <form className="flex gap-2 border-t border-border p-3" onSubmit={(e) => { e.preventDefault(); if (msg.trim()) chat.mutate(); }}>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,application/pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) attach.mutate(f); e.target.value = ""; }} />
            <Button type="button" variant="outline" aria-label="Attach receipt" disabled={attach.isPending} onClick={() => fileRef.current?.click()}>
              <Paperclip className="h-4 w-4" />
            </Button>
            <Textarea rows={1} className="min-h-9" value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Message…" />
            <Button type="submit" disabled={chat.isPending}>Send</Button>
          </form>
        ) : null}
      </section>
    </div>
  );
}
