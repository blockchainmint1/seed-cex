import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { BackToBalances } from "@/components/site/BackToBalances";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { parseSpend } from "@/lib/billing/plans";
import { BadgeCheck, Lock, Users } from "lucide-react";
import { listOffers, openTrade } from "@/lib/p2p.functions";
import { fmtCoinPrice, P2P_ASSET_IDS, P2P_ASSETS, PAYMENT_METHODS, type P2pAsset } from "@/lib/p2p-config";
import { PresenceBadge, SellerBadge } from "@/components/p2p/SellerBadge";
import { useSession } from "@/hooks/use-session";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { p2pErrorDetails } from "@/lib/p2p-errors";
import { P2pErrorAlert } from "@/components/p2p/P2pErrorAlert";
import { offeredAddress, p2pReturnPath, parseDeliverSearch, type DeliverSearch } from "@/lib/p2p-deliver";

const title = "P2P Marketplace — Buy crypto from real people | Seeds";
const description =
  "Buy TSD, TXC, ISK, ZCU, BTC, USDC, USDT and XMR directly from verified sellers with Zelle, Venmo, Cash App, bank transfer or cash. Seller funds are verified on-chain.";

export const Route = createFileRoute("/p2p/")({
  staticData: { sitemap: true },
  // ?asset=TSD opens the list already filtered (used by partner apps linking in).
  // offer / to / app: a partner wallet's hand-off (rules in src/lib/p2p-deliver.ts).
  validateSearch: (search: Record<string, unknown>): { asset?: P2pAsset; spend?: number; region?: string } & DeliverSearch => {
    const raw = typeof search["asset"] === "string" ? search["asset"].toUpperCase() : "";
    const asset = P2P_ASSET_IDS.find((a) => a === raw);
    // ?spend= fills "I want to spend $" (top-up packs on Billing and the setup guide).
    const spend = parseSpend(search["spend"]);
    const region = typeof search["region"] === "string" ? search["region"].trim().slice(0, 80) : "";
    return { ...(asset ? { asset } : {}), ...(spend ? { spend } : {}), ...(region ? { region } : {}), ...parseDeliverSearch(search) };
  },
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Market,
});

type Offer = Awaited<ReturnType<typeof listOffers>>[number];

function Market() {
  const [side, setSide] = useState<"sell" | "buy">("sell");
  const [onlineOnly, setOnlineOnly] = useState(false);
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  // Re-checked here: unvalidated address parts can still reach useSearch through the root route.
  const deliver = parseDeliverSearch(search as Record<string, unknown>);
  const [asset, setAsset] = useState<P2pAsset | undefined>(search.asset);
  const [method, setMethod] = useState<string>("");
  const region = search.region ?? "";
  // Re-checked here for the same reason as the address parts above.
  const spend = parseSpend((search as Record<string, unknown>)["spend"]);
  const [amount, setAmount] = useState(spend ? String(spend) : "");
  const [buying, setBuying] = useState<Offer | null>(null);
  const fetchOffers = useServerFn(listOffers);
  const offers = useQuery({
    queryKey: ["p2p-offers", side, onlineOnly, asset, method, region, amount],
    queryFn: () =>
      fetchOffers({ data: { side, onlineOnly, asset, method: method || undefined, region: region.trim() || undefined, amount: Number(amount) || undefined } }),
    refetchInterval: 60_000,
  });
  // A partner link may name the ad the member tapped: open it once, when the list has it.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !deliver.offer) return;
    const hit = offers.data?.find((o) => o.id === deliver.offer && (!search.asset || o.asset === search.asset));
    if (hit) { opened.current = true; setBuying(hit); }
  }, [offers.data, deliver.offer, search.asset]);

  return (
    <div className="mx-auto max-w-7xl px-5 py-10">
      <BackToBalances />
      <section className="mb-8 grid gap-6 md:grid-cols-[1.4fr_1fr] md:items-end">
        <div>
          <p className="font-mono text-xs tracking-widest text-primary uppercase">Peer to peer</p>
          <h1 className="mt-2 font-display text-4xl font-extrabold tracking-tight md:text-5xl">
            Buy crypto from real people.
          </h1>
          <p className="mt-3 max-w-xl text-muted-foreground">
            Pay a seller with Zelle, Venmo, a bank transfer or cash. Every seller's coins sit in their own trading pocket
            and we check them on-chain before you pay. Nobody here holds your money, us included.
          </p>
          <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <Link to="/p2p/overview" className="font-semibold text-primary hover:underline">How Seeds P2P works →</Link>
            <Link to="/p2p/sell" className="font-semibold text-primary hover:underline">Become a seller →</Link>
          </p>
        </div>
        <div className="grid gap-2 text-sm">
          {[
            [BadgeCheck, "Verified funds", "Seller coins checked on-chain and reserved for your trade."],
            [Lock, "Lock + watch", "If a seller moves reserved coins, the trade is flagged instantly."],
            [Users, "Jury + admins", "Disputes reviewed by experienced traders, finalized by Seeds."],
          ].map(([Icon, h, b]) => {
            const I = Icon as typeof Lock;
            return (
              <div key={h as string} className="flex gap-3 rounded-sm border border-border bg-surface p-3">
                <I className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <div><b>{h as string}</b> <span className="text-muted-foreground">{b as string}</span></div>
              </div>
            );
          })}
        </div>
      </section>

      {deliver.to ? (
        <div className="mb-4 rounded-sm border border-border bg-surface p-3 text-sm" data-testid="deliver-banner">
          <b>This link carries a delivery address.</b>{" "}
          <span className="text-muted-foreground">When you buy TSD here, you can have it sent to this address instead of a Seeds trading pocket. You'll confirm it before any trade opens.</span>
          <p className="mt-1 break-all font-mono text-xs">{deliver.to}</p>
        </div>
      ) : null}

      <div className="mb-3 flex rounded-sm border border-border text-sm w-fit">
        {(["sell", "buy"] as const).map((x) => (
          <button key={x} onClick={() => setSide(x)} className={`px-4 py-2 font-display font-bold ${side === x ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>
            {x === "sell" ? "Buy crypto" : "Sell crypto"}
          </button>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex max-w-full flex-wrap rounded-sm border border-border">
          {[undefined, ...P2P_ASSET_IDS].map((a) => (
            <button
              key={a ?? "all"}
              onClick={() => setAsset(a)}
              className={`px-3 py-1.5 font-mono text-xs uppercase ${asset === a ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
            >
              {a ?? "All"}
            </button>
          ))}
        </div>
        <select
          value={method}
          onChange={(e) => setMethod(e.target.value)}
          className="h-9 rounded-sm border border-border bg-background px-2 text-sm"
        >
          <option value="">Any payment method</option>
          {PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}
        </select>
        <Input className="h-9 w-56" aria-label="Country, region or postal code" placeholder="Country, region or postal code" value={region} onChange={(e) => navigate({ replace: true, search: (prev) => ({ ...prev, ...(e.target.value ? { region: e.target.value } : { region: undefined }) }) })} />
        <Input className="h-9 w-40" placeholder="I want to spend $" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground"><input type="checkbox" checked={onlineOnly} onChange={(e) => setOnlineOnly(e.target.checked)} /> Online now</label>
      </div>

      <section className="rounded-sm border border-border bg-surface">
        <div className="hidden grid-cols-[2fr_1fr_1fr_1.4fr_auto] gap-4 border-b border-border px-4 py-2 font-mono text-[10px] tracking-widest text-muted-foreground uppercase md:grid">
          <span>{side === "sell" ? "Seller" : "Buyer"}</span><span>Price</span><span>Limits</span><span>Payment</span><span />
        </div>
        {offers.isLoading ? (
          <p className="p-6 text-sm text-muted-foreground">Checking seller pockets on-chain…</p>
        ) : !offers.data?.length ? (
          <p className="p-6 text-sm text-muted-foreground">
            {side === "sell" ? "No verified sellers match yet." : "No buy ads match yet."} <Link to="/p2p/sell" className="text-primary">Become a seller and post the first one.</Link>
          </p>
        ) : (
          offers.data.map((o) => (
            <div key={`${o.id}:${o.asset}`} className="grid gap-3 border-b border-border px-4 py-4 last:border-0 md:grid-cols-[2fr_1fr_1fr_1.4fr_auto] md:items-center md:gap-4">
              <div>
                <SellerBadge handle={o.seller.handle} stats={o.seller.stats} miner={o.seller.miner} />
                {o.seller.location ? <div className="mt-1 font-mono text-[11px] text-muted-foreground">{o.seller.location}</div> : null}
                <div className="mt-1 flex flex-wrap gap-2 font-mono text-[10px] uppercase">
                  <PresenceBadge online={o.seller.online} />
                  {o.seller.hmeMember ? <span className="text-primary">HME member</span> : null}
                  {o.newBuyerMax > 0 ? <span className="text-muted-foreground">New buyers ≤ ${o.newBuyerMax}</span> : null}
                  {o.minTrades > 0 ? <span className="text-muted-foreground">{o.minTrades}+ trades required</span> : null}
                  {o.mirrorUsdc ? <span className="text-primary">TSD-backed USDC</span> : null}
                </div>
              </div>
              <div>
                <div className="font-mono text-lg">${fmtCoinPrice(o.price)} <span className="text-xs text-muted-foreground">/ {o.asset}</span></div>
                <div className="font-mono text-[11px] text-muted-foreground">fee {o.feePct}%{o.priceMode === "market" ? ` · market ${o.marginPct >= 0 ? "+" : ""}${o.marginPct}%` : ""}</div>
              </div>
              <div className="font-mono text-xs">
                ${o.minFiat.toLocaleString(undefined, { maximumFractionDigits: 2 })} – ${o.maxFiat.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                {o.side === "sell" ? (
                  <div className={o.fundsOk ? "flex items-center gap-1 text-[11px] text-primary" : "flex items-center gap-1 text-[11px] text-destructive"}>
                    <BadgeCheck className="h-3 w-3" /> {o.fundsOk ? "funds verified" : "no verified funds"}
                  </div>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-1">
                {o.methods.map((m) => (
                  <span key={m} className="rounded-sm border border-border px-1.5 py-0.5 text-[11px]">{m}</span>
                ))}
              </div>
              <Button onClick={() => setBuying(o)}>{o.side === "sell" ? "Buy" : "Sell"} {o.asset}</Button>
            </div>
          ))
        )}
      </section>
      <p className="mt-3 font-mono text-[11px] text-muted-foreground">
        Sellers ranked by trust score, verified funds we can reach and how fast they respond.
      </p>

      {buying ? <BuyDialog offer={buying} deliver={deliver} asset={asset} onClose={() => setBuying(null)} /> : null}
    </div>
  );
}

function BuyDialog({ offer, deliver, asset, onClose }: { offer: Offer; deliver: DeliverSearch; asset: P2pAsset | undefined; onClose: () => void }) {
  const outside = offeredAddress(offer, deliver.to);
  const [dest, setDest] = useState<"outside" | "pocket">("outside");
  const [accepted, setAccepted] = useState(false);
  const sendOutside = outside !== null && dest === "outside";
  const { user } = useSession();
  const navigate = useNavigate();
  const [fiat, setFiat] = useState(String(offer.minFiat));
  const [method, setMethod] = useState(offer.methods[0]);
  const open = useServerFn(openTrade);
  const sellAd = offer.side === "buy"; // I'm the seller answering a buy ad
  const [instructions, setInstructions] = useState("");
  const n = Number(fiat) || 0;
  const fee = n * (offer.feePct / 100);
  const get = (n - fee) / offer.price;
  const m = useMutation({
    mutationFn: () => open({ data: { offerId: offer.id, fiat: n, method, deliveryAsset: offer.asset, instructions: sellAd && instructions.trim() ? instructions.trim() : undefined, ...(sendOutside ? { buyerAddress: outside, buyerAddressConfirmed: accepted, ...(deliver.app ? { deliveryApp: deliver.app } : {}) } : {}) } }),
    onSuccess: (r) => navigate({ to: "/p2p/trade/$id", params: { id: r.id } }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{sellAd ? `Sell ${offer.asset} to ${offer.seller.handle}` : `Buy ${offer.asset} from ${offer.seller.handle}`}</DialogTitle></DialogHeader>
        {!user ? (
          <div className="space-y-3 text-sm">
            <p>Sign in to start a trade.</p>
            <Link to="/auth" search={{ redirect: p2pReturnPath({ asset, offer: offer.id, to: deliver.to, app: deliver.app }) }}><Button>Sign in with Honest.Money</Button></Link>
          </div>
        ) : (
          <div className="space-y-4 text-sm">
            <label className="block">
              <span className="font-mono text-[11px] text-muted-foreground uppercase">{sellAd ? "Buyer pays you (USD)" : "You pay (USD)"}</span>
              <Input value={fiat} onChange={(e) => { setFiat(e.target.value); m.reset(); }} inputMode="decimal" />
              <span className="font-mono text-[11px] text-muted-foreground">${offer.minFiat.toLocaleString(undefined, { maximumFractionDigits: 2 })} – ${offer.maxFiat.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
            </label>
            <label className="block">
              <span className="font-mono text-[11px] text-muted-foreground uppercase">{sellAd ? "Get paid with" : "Pay with"}</span>
              <select value={method} onChange={(e) => { setMethod(e.target.value); m.reset(); }} className="mt-1 h-9 w-full rounded-sm border border-border bg-background px-2">
                {offer.methods.map((x) => <option key={x}>{x}</option>)}
              </select>
            </label>
            <div className="space-y-1 rounded-sm border border-border bg-surface p-3 font-mono text-xs">
              <div className="flex justify-between"><span>Price</span><span>${fmtCoinPrice(offer.price)} / {offer.asset}</span></div>
              <div className="flex justify-between"><span>Seller fee ({offer.feePct}%)</span><span>${fee.toFixed(2)}</span></div>
              <div className="flex justify-between text-sm text-primary"><span>{sellAd ? "You send" : "You get"}</span><span>{get > 0 ? get.toFixed(P2P_ASSETS[offer.asset].decimals) : "0"} {offer.asset}</span></div>
              <div className="flex justify-between text-muted-foreground"><span>Time to pay</span><span>{offer.windowMinutes} min</span></div>
            </div>
            {offer.mirrorUsdc ? (
              <div className="rounded-sm border border-primary/40 bg-primary/5 p-3 text-xs" data-testid="mirror-buyer-note">
                <b>This seller holds TSD; you receive exactly {get > 0 ? get.toFixed(2) : "the shown"} USDC on Ethereum.</b>
                <p className="mt-1 text-muted-foreground">Conversion starts only after the seller confirms your payment. It can take longer than TSD delivery. If it stalls, you wait for USDC—no TSD substitute, and the reservation stays in place.</p>
              </div>
            ) : null}
            {offer.terms ? <p className="text-xs text-muted-foreground">Seller terms: {offer.terms}</p> : null}
            {sellAd ? (
              <label className="block">
                <span className="font-mono text-[11px] text-muted-foreground uppercase">How should they pay you? (leave blank to reuse your saved details for {method})</span>
                <textarea rows={3} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Zelle: you@email.com (Jane D.)" className="mt-1 w-full rounded-sm border border-border bg-background p-2 text-sm" />
                <span className="font-mono text-[11px] text-muted-foreground">Coins come from your HME trading pocket, stay reserved, and leave only when you tap Approve in Telegram.</span>
              </label>
            ) : outside ? (
              <fieldset className="space-y-2 rounded-sm border border-border p-3" data-testid="deliver-choice">
                <legend className="px-1 font-mono text-[11px] text-muted-foreground uppercase">Where your {offer.asset} goes</legend>
                <label className="flex items-start gap-2">
                  <input type="radio" name="p2p-dest" className="mt-1" checked={dest === "outside"} onChange={() => { setDest("outside"); m.reset(); }} />
                  <span className="min-w-0">
                    <b>The address in the link you opened (outside Seeds)</b>
                    <span className="mt-0.5 block break-all font-mono text-xs">{outside}</span>
                  </span>
                </label>
                <label className="flex items-start gap-2">
                  <input type="radio" name="p2p-dest" className="mt-1" checked={dest === "pocket"} onChange={() => { setDest("pocket"); m.reset(); }} />
                  <span><b>My Seeds trading pocket</b> <span className="text-muted-foreground">(needs a linked wallet)</span></span>
                </label>
                {dest === "outside" ? (
                  <label className="flex items-start gap-2 border-t border-border pt-2 text-xs">
                    <input type="checkbox" className="mt-0.5" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
                    <span>I checked this address and it is mine. Seeds can't get coins back from a wrong address. If someone else sent you this link, choose your trading pocket instead.</span>
                  </label>
                ) : null}
              </fieldset>
            ) : (
              <p className="text-xs text-muted-foreground">Coins go to your HME trading pocket. Payment instructions appear once the trade opens.</p>
            )}
            {!offer.seller.online ? (
              <p className="border-l-2 border-warn pl-3 text-xs text-foreground">
                {offer.seller.handle} is offline right now. You can still open the trade, but they may not reply or send your coins until they're back.
              </p>
            ) : null}
            {m.error ? (
              <div className="space-y-2">
                <P2pErrorAlert error={p2pErrorDetails(m.error, "trade")} />
                {/wallet/i.test((m.error as Error).message) ? (
                  <Link to="/account/security" className="inline-block text-xs font-semibold text-primary underline">Link your wallet in Security settings</Link>
                ) : null}
              </div>
            ) : null}
            <Button className="w-full" disabled={m.isPending || n < offer.minFiat || n > offer.maxFiat || (sendOutside && !accepted)} onClick={() => m.mutate()}>
              {m.isPending ? "Verifying funds…" : "Open trade"}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
