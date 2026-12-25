import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { getMarketStats } from "@/lib/market.functions";
import { getPlatformBalanceTotal } from "@/lib/balance-snapshot/balance-snapshot.functions";
import { fmtTsd, fmtTsdCompact, THOR_MARKETS, thorMarketForBookBase } from "@/lib/markets/thor-markets";
import { thorMarketsQuery, marketsErrorText } from "@/components/markets/ThorMarketBits";
import { HOME_PRICE_PAIR, PAIRS, fmtPairPrice, priceUnitLabel } from "@/lib/chains";
import { HomeSpotlight } from "@/components/ads/AdSpots";
import { liveAdsQuery } from "@/components/ads/live-ads";
import { adsForSpot } from "@/lib/ads/ad-rules";
import markAsset from "@/assets/home/seeds-mark.svg.asset.json";
import stillMark from "@/assets/logo/seeds-symbol-green.png.asset.json";
import stillCoin from "@/assets/seeds-cold-storage-coin.jpg.asset.json";
import metamask from "@/assets/home/w-metamask.svg.asset.json";
import phantom from "@/assets/home/w-phantom.svg.asset.json";
import ledger from "@/assets/home/w-ledger.svg.asset.json";
import trezor from "@/assets/home/w-trezor.svg.asset.json";
import { POCKET_ICON, WAY_ART, ZERO_ART } from "./home-art";
import { CoinWaitlist } from "./CoinWaitlist";

// Primary THORChain markets plus the order-book pairs THORChain doesn't trade.
const ACTIVE_MARKETS = THOR_MARKETS.length + PAIRS.filter((p) => !(p.quote === "TSD" && thorMarketForBookBase(p.base))).length;

const SIGN_IN = { redirect: "/account" } as const;
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

const Arrow = () => <span className="arr" aria-hidden="true">&rarr;</span>;
const art = (html: string) => ({ __html: html.replaceAll("seeds-mark.svg", markAsset.url) });

type LiveAds = Awaited<ReturnType<NonNullable<typeof liveAdsQuery.queryFn>>>;

/** Real 24-hour line for the featured market, drawn from the hourly closes Seeds already has. */
function trendPath(points: number[], w: number, h: number, pad: number) {
  if (points.length < 2) return null;
  const min = Math.min(...points);
  const span = Math.max(...points) - min || 1;
  let d = "";
  let x = 0;
  let y = 0;
  points.forEach((p, i) => {
    x = (i * w) / (points.length - 1);
    y = h - pad - ((p - min) / span) * (h - 2 * pad);
    d += `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
  });
  return { d, x, y };
}

const pct = (v: number | null) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(2)}%`);

export function StudioHome({ ads }: { ads: LiveAds | null }) {
  const root = useRef<HTMLDivElement>(null);
  const [way, setWay] = useState(0);
  const [featured, setFeatured] = useState(0);

  // Phones, touch devices and reduced-motion visitors keep the server-rendered stills.
  useIsoLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const motion = window.matchMedia("(min-width: 1024px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)");
    let stop: (() => void) | null = null;
    let gone = false;
    let generation = 0;
    const syncMotion = () => {
      const current = ++generation;
      stop?.();
      stop = null;
      if (!motion.matches) return;
      void import("./home-motion").then((m) => {
        if (gone || current !== generation || !motion.matches) return;
        try {
          stop = m.initHomeMotion(el);
        } catch {
          el.classList.remove("gl", "stage-on");
        }
      }).catch(() => el.classList.remove("gl", "stage-on"));
    };
    syncMotion();
    motion.addEventListener("change", syncMotion);
    return () => {
      gone = true;
      motion.removeEventListener("change", syncMotion);
      stop?.();
    };
  }, []);

  const live = useQuery({ ...liveAdsQuery, initialData: ads ?? undefined });
  const spotlight = adsForSpot(live.data?.ads ?? [], "home_spotlight", { nowMs: live.data?.nowMs ?? ads?.nowMs ?? 0 });
  const paidSpotlight = spotlight.some((a) => !a.house);

  const stats = useQuery({
    queryKey: ["market-stats", HOME_PRICE_PAIR],
    queryFn: () => getMarketStats({ data: { pair: HOME_PRICE_PAIR } }),
    refetchInterval: 30_000,
  });
  const thor = useQuery(thorMarketsQuery);
  const markets = (thor.data ?? []).slice(0, 6);
  // Sum of every linked wallet's latest daily snapshot; coins never leave members' own wallets.
  const onPlatform = useQuery({ queryKey: ["platform-balance-total"], queryFn: () => getPlatformBalanceTotal(), refetchInterval: 300_000 });
  const platformUsd = onPlatform.data?.usd ?? 0;

  const feat = markets[Math.min(featured, Math.max(0, markets.length - 1))];
  const featDown = (feat?.day.changePct ?? 0) < 0;
  const featColor = featDown ? "var(--down)" : "var(--green)";
  const trend = feat ? trendPath(feat.spark, 588, 200, 16) : null;

  const ways = [
    { tag: "Active traders", title: "A real order book. No deposits.", body: "Limit and market orders that settle from your own wallet.", cta: <Link className="go" to="/markets">Open markets <span aria-hidden="true">&rarr;</span></Link> },
    { tag: "Cash buyers", title: "Buy crypto with Zelle, Venmo or cash.", body: "Trade person to person. A seller's coins are checked before you pay.", cta: <Link className="go" to="/p2p">Browse P2P offers <span aria-hidden="true">&rarr;</span></Link> },
    { tag: "Self-custody savers", title: "Your keys in a coin you can hold.", body: "Cold storage that works with a tap of your phone.", cta: <a className="go" href="#coin">Meet the SEEDS coin <span aria-hidden="true">&rarr;</span></a> },
    { tag: "Communities", title: "Bring your followers somewhere honest.", body: "Share Seeds with your audience through the affiliate programme.", cta: <Link className="go" to="/influencers">Become an affiliate <span aria-hidden="true">&rarr;</span></Link> },
  ];

  return (
    <div ref={root} className="s36" id="top">
      <canvas id="gl" aria-hidden="true" />

      <section className="hero">
        <canvas id="stage" aria-hidden="true" />
        <img className="stage-fallback" src={stillMark.url} alt="" width={341} height={319} fetchPriority="high" data-testid="home-still-mark" />
        <div className="wrap">
          <div className="hero-grid">
            <div>
              <p className="mono hero-in"><span>THE SELF-CUSTODIAL EXCHANGE</span></p>
              <h1 aria-label="Trade crypto. Keep your keys.">
                <span className="w" aria-hidden="true"><span>Trade</span></span>{" "}
                <span className="w" aria-hidden="true"><span>crypto.</span></span>
                <br />
                <span className="w" aria-hidden="true"><span>Keep</span></span>{" "}
                <span className="w" aria-hidden="true"><span>your</span></span>{" "}
                <span className="w" aria-hidden="true"><span>keys.</span></span>
              </h1>
              <p className="lede hero-in">A live order book where every trade settles wallet to wallet. Seeds never holds your coins.</p>
              <div className="cta-row hero-in">
                <Link className="btn btn-primary magnetic" to="/auth" search={SIGN_IN}>Get started <Arrow /></Link>
                <a className="btn btn-ghost" href="#how">See how it works</a>
              </div>
            </div>
          </div>
          <div className="facts">
            <div className="fact"><b>0</b><span>member coins held by Seeds</span></div>
            <div className="fact"><b>{ACTIVE_MARKETS}</b><span>active markets across THORChain and Seeds</span></div>
            <div className="fact"><b>{platformUsd > 0 ? `$${Math.round(platformUsd).toLocaleString("en-US")}` : "—"}</b><span>available to trade, in members' own wallets.</span></div>
            <div className="fact"><b>{stats.data?.last != null ? fmtPairPrice(stats.data.last, HOME_PRICE_PAIR) : "—"}</b><span>last price, {priceUnitLabel(HOME_PRICE_PAIR)}, on the live order book.</span></div>
          </div>
        </div>
      </section>

      <section className="paths" id="paths">
        <div className="wrap">
          <div className="paths-head">
            <h2 data-split>Pick the way you want in.</h2>
          </div>
          <div className="ways-grid rv">
            <ul className="ways" id="ways">
              {ways.map((w, i) => (
                <li key={w.tag} className={`way${i === way ? " on" : ""}`}>
                  <button className="way-btn" type="button" aria-expanded={i === way} aria-controls={`way${i}`} onClick={() => setWay(i)} onMouseEnter={() => setWay(i)}>
                    <span className="mono">{w.tag}</span>
                  </button>
                  <div className="way-more" id={`way${i}`}>
                    <div><h3 className="way-t">{w.title}</h3><p>{w.body}</p>{w.cta}</div>
                  </div>
                </li>
              ))}
            </ul>
            <div className="way-stage" aria-hidden="true">
              {WAY_ART.map((html, i) => (
                <div key={i} className={`vis${i === way ? " on" : ""}`} dangerouslySetInnerHTML={art(html)} />
              ))}
            </div>
          </div>
          <div className="also rv">
            <Link to="/ai"><span>Seeds AI baskets<small>Build a coin basket with plain rules and approve each trade.</small></span><span aria-hidden="true">&rarr;</span></Link>
            <Link to="/list"><span>List your coin<small>No volume or market-maker requirements. Listing fees are paid by coin teams, never by traders.</small></span><span aria-hidden="true">&rarr;</span></Link>
          </div>
        </div>
      </section>

      {paidSpotlight ? <div className="dark bg-background text-foreground"><HomeSpotlight ads={spotlight} /></div> : null}

      <section id="how">
        <div className="wrap" id="howPin">
          <div className="how-grid">
            <div>
              <h2 data-split>Three steps to your first trade.</h2>
              <ol className="steps">
                <li className="step on"><h3>Sign in your way</h3><p>Use your Honest.Money membership, a Cold Storage Coin or your own wallet. No KYC. No deposit forms.</p></li>
                <li className="step"><h3>Link your wallet</h3><p>Link a separate trading pocket from HME Wallet with a QR code, or from MetaMask, Ledger or another wallet. Your recovery phrase stays with you.</p></li>
                <li className="step"><h3>Trade and settle</h3><p>Place limit or market orders. Approve in Telegram and the trade settles on-chain, wallet to wallet.</p></li>
              </ol>
            </div>
            <div>
              <div className="stage" id="flow" role="img" aria-label="A trade moves from your trading pocket, through the Seeds order book, to the other trader's wallet. Seeds holds no member coins.">
                <div className="node" id="nA"><span className="node-ic" aria-hidden="true" dangerouslySetInnerHTML={{ __html: POCKET_ICON }} /><span className="mono">You</span><b>Your trading pocket</b><small>Your phrase stays with you</small></div>
                <div className="wire" id="w1"><i /></div>
                <div className="node core" id="nB"><span className="node-ic" aria-hidden="true"><span className="leaf" /></span><span className="mono">Seeds</span><b>Live order book</b><small>Coins held by Seeds: 0</small></div>
                <div className="wire" id="w2"><i /></div>
                <div className="node" id="nC"><span className="node-ic" aria-hidden="true" dangerouslySetInnerHTML={{ __html: POCKET_ICON }} /><span className="mono">Other trader</span><b>Their wallet</b><small>Settled on-chain</small></div>
                <span className="token" id="tok" aria-hidden="true" />
              </div>
              <div className="terms">
                <div><b>TSD</b>The unit prices are shown in. 1 TSD = $1.</div>
                <div><b>Trading pocket</b>A separate part of your wallet for what you are trading now.</div>
                <div><b>Seeds Key page</b>Where a coin or outside wallet signs in, so your phrase never reaches Seeds.</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="connect" id="start">
        <div className="wrap">
          <div className="connect-card rv">
            <div>
              <h2 data-split>Bring the wallet you already use.</h2>
              <p className="lede">Link HME Wallet with a QR code, or sign in with a Cold Storage Coin, MetaMask, Ledger or another wallet on the separate Seeds Key page. Your recovery phrase never reaches Seeds.</p>
              <Link className="btn btn-primary magnetic" to="/auth" search={SIGN_IN}>Link a wallet <Arrow /></Link>
            </div>
            <ul className="wallets">
              <li className="own"><i><span className="leaf" aria-hidden="true" /></i><span>HME Wallet<small>Keys stay on your phone</small></span></li>
              <li><img src={metamask.url} alt="" width={38} height={38} loading="lazy" />MetaMask</li>
              <li><img src={phantom.url} alt="" width={38} height={38} loading="lazy" />Phantom</li>
              <li><img src={ledger.url} alt="" width={38} height={38} loading="lazy" />Ledger</li>
              <li><img src={trezor.url} alt="" width={38} height={38} loading="lazy" />Trezor</li>
              <li><i><span className="leaf" aria-hidden="true" /></i>Cold Storage Coin</li>
              <li className="hub" aria-hidden="true"><b><span className="leaf" /></b></li>
            </ul>
          </div>
        </div>
      </section>

      <section className="markets" id="markets">
        <div className="wrap">
          <div className="m-head">
            <h2 data-split>Trade the pairs that matter.</h2>
            <Link className="btn btn-ghost" to="/markets">View all {ACTIVE_MARKETS} markets <Arrow /></Link>
          </div>
          {markets.length === 0 || !feat ? (
            <p className="m-note">{thor.error ? marketsErrorText(thor.error) : "Markets loading…"}</p>
          ) : (
            <div className="m-grid">
              <div className="m-feat rv" id="mFeat">
                <div className="f-top"><span>{feat.base} <em>/ TSD</em></span><span className={`chg${featDown ? "" : " up"}`}>{pct(feat.day.changePct)}</span></div>
                <div className="f-price"><b>{fmtTsd(feat.price)}</b><span className="mono">TSD</span></div>
                {trend ? (
                  <svg key={feat.slug} className="f-chart" viewBox="0 0 600 200" aria-hidden="true">
                    <path className="f-area" d={`${trend.d}L588 200L0 200Z`} fill={featColor} />
                    <path className="f-line" d={trend.d} pathLength={1} fill="none" stroke={featColor} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
                    <circle className="f-ping" cx={trend.x} cy={trend.y} r={6} fill={featColor} />
                    <circle className="f-dot" cx={trend.x} cy={trend.y} r={6} fill={featColor} />
                  </svg>
                ) : <div className="f-chart" />}
                <div className="f-foot">
                  <span className="f-vol"><span className="mono">24h volume</span><b>{fmtTsdCompact(feat.day.volume)}</b></span>
                  <Link className="btn btn-primary" to="/markets/$slug" params={{ slug: feat.slug }}>Open {feat.base} <Arrow /></Link>
                </div>
              </div>
              <div className="m-table" id="mTable">
                <div className="m-row th"><span>Market</span><span>Price (TSD)</span><span style={{ textAlign: "right" }}>24h</span><span className="hide go" /></div>
                {markets.map((m, i) => (
                  <Link key={m.slug} className={`m-row${i === featured ? " on" : ""}`} to="/markets/$slug" params={{ slug: m.slug }} onMouseEnter={() => setFeatured(i)} onFocus={() => setFeatured(i)}>
                    <span className="pair">{m.base} <em>/ TSD</em></span>
                    <span className="price">{fmtTsd(m.price)}</span>
                    <span className={`chg${(m.day.changePct ?? 0) < 0 ? "" : " up"}`}>{pct(m.day.changePct)}</span>
                    <span className="go" aria-hidden="true">&rarr;</span>
                  </Link>
                ))}
              </div>
            </div>
          )}
          <p className="m-note">Live prices and volume come from THORChain, so the numbers reflect the wider network, not only trades on Seeds. 1 TSD = $1. The line is the last 24 hours.</p>
        </div>
      </section>

      <section className="coin-sec" id="coin">
        <div className="wrap">
          <div className="coin-grid">
            <div className="coin-slot" data-coin="show" id="coinDrag"><img className="coin-fallback" src={stillCoin.url} alt="SEEDS physical cold-storage coin" width={1254} height={1254} loading="lazy" /><span className="drag-hint">Tap or drag to spin</span></div>
            <div>
              <p className="mono rv">Physical cold storage</p>
              <h2 data-split style={{ marginTop: 14 }}>The SEEDS coin.</h2>
              <p className="lede rv">A tamper-evident metal coin that holds your encrypted seed. Tap it to your phone, scan the QR, and you are in.</p>
              <ul className="specs rv">
                <li>Encrypted BIP-39 seed sealed in metal</li>
                <li>Tap-to-unlock NFC with a QR backup</li>
                <li>No app stores and no seed sheets</li>
              </ul>
              <div className="price-tag rv"><b>$20</b><span>ships worldwide</span></div>
              <CoinWaitlist />
            </div>
          </div>
        </div>
      </section>

      <section className="proof" id="proof">
        <div className="wrap">
          <div className="proof-grid">
            <div className="zero" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ZERO_ART }} />
            <div>
              <p className="zero-cap rv">How custody works on Seeds</p>
              <h2 data-split>Member coins held by Seeds.</h2>
              <p className="lede rv">Zero is the point. Trades settle from your own trading pocket, so there is no shared account to lose. To settle the trades you approve, Seeds keeps a locked, time-limited key to that one pocket, and the custody ledger shows the live count.</p>
              <div className="ledger rv"><div><span>Seeds</span><i /><em>0 coins</em></div><div><span>Your wallets</span><i><b /></i><em>Every coin</em></div></div>
              <Link className="btn btn-ghost rv" to="/custody">Open the custody ledger <Arrow /></Link>
            </div>
          </div>
          <div className="safe">
            <div className="rv"><b>Start small</b><span>Trades are irreversible once broadcast, so test with a small amount first.</span></div>
            <div className="rv"><b>Keep the pocket light</b><span>Hold only what you are actively trading in your trading pocket.</span></div>
            <div className="rv"><b>Guard your phrase</b><span>Never share your recovery phrase with anyone. Seeds will never ask for it.</span></div>
          </div>
        </div>
      </section>

      <section className="final">
        <div className="wrap">
          <h2 data-split>Your keys. A real exchange.</h2>
          <div className="cta-row rv">
            <Link className="btn btn-primary magnetic" to="/auth" search={SIGN_IN}>Get started <Arrow /></Link>
            <Link className="btn btn-ghost" to="/markets">Explore markets</Link>
          </div>
        </div>
        <span className="final-mark" aria-hidden="true"><span className="leaf" /></span>
      </section>
    </div>
  );
}
