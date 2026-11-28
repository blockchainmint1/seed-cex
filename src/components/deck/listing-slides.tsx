import type { ReactNode } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  FileCheck,
  HandCoins,
  KeyRound,
  LineChart,
  LockKeyhole,
  MessagesSquare,
  ShieldCheck,
  Sprout,
  TreeDeciduous,
  Trees,
  Trophy,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { Logo, SlideFrame, type DeckSlide } from "./layout";
import { terms } from "./terms";
import poster from "@/assets/genesis/seeds_genesis_final_poster.jpg.asset.json";
import education from "@/assets/ignite-glow-art.jpg.asset.json";
export const LISTING_HERO_IMAGE = poster.url;

const Kicker = ({ children }: { children: ReactNode }) => <p className="vision-kicker">{children}</p>;
const Title = ({ children, className = "" }: { children: ReactNode; className?: string }) => <h2 className={`vision-title ${className}`}>{children}</h2>;
const Note = ({ children }: { children: ReactNode }) => <p className="vision-note">{children}</p>;
const Apply = ({ children = "Apply to list on Seeds" }: { children?: ReactNode }) => (
  <a href="#apply" className="vision-apply">
    {children}<ArrowUpRight aria-hidden="true" />
  </a>
);

function Frame({ n, children, tone = "" }: { n: number; children: ReactNode; tone?: string }) {
  return (
    <SlideFrame n={n} total={listingSlides.length} listing className={`vision-slide ${tone}`}>
      {children}
    </SlideFrame>
  );
}

function Point({ number, title, children, icon }: { number?: string; title: string; children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="vision-point">
      <div className="vision-point-top">
        {number && <span className="vision-point-number">{number}</span>}
        {icon && <span className="vision-point-icon">{icon}</span>}
      </div>
      <h3>{title}</h3>
      <p>{children}</p>
    </div>
  );
}

function CommunityHomeHero() {
  return (
    <div className="slide-content listing-slide listing-playful !p-0">
      <img src={poster.url} alt="Official Seeds tree and roots artwork" className="absolute inset-0 h-full w-full object-cover" />
      <div className="cover-shade absolute inset-0" />
      <div className="listing-stamp" aria-hidden="true"><Sprout /><span>ROOTED IN<br />OWNERSHIP</span></div>
      <div className="relative flex h-full flex-col p-[100px]">
        <div className="self-start"><Logo large /></div>
        <div className="my-auto max-w-[1450px]">
          <p className="slide-kicker mb-8">Seeds / A home for your community</p>
          <h1 className="listing-hero-title">The place your<br />community<br /><span className="text-deck-leaf">calls home.</span></h1>
          <p className="slide-body-lg mt-10 max-w-[1150px]">You’ll be on lots of exchanges.<br />Build your community’s home on Seeds.</p>
        </div>
        <div className="border-t border-deck-line pt-8">
          <div className="slide-chrome flex justify-between"><span>A LISTING INVITATION FROM HONEST.MONEY</span><span>01 / 12</span></div>
        </div>
      </div>
    </div>
  );
}

function Closing() {
  return (
    <div className="slide-content vision-slide vision-cover vision-closing !p-0">
      <img src={poster.url} alt="Official Seeds tree and roots artwork" className="absolute inset-0 h-full w-full object-cover" />
      <div className="vision-closing-shade absolute inset-0" />
      <div className="relative flex h-full flex-col p-[80px_100px_60px]">
        <Logo large />
        <div className="my-auto max-w-[1560px]">
          <Kicker>A note from the people building Honest.Money</Kicker>
          <h2 className="vision-closing-title">They already believe.<br />Now give them<br /><span>a place to belong.</span></h2>
          <p className="vision-closing-copy">Not another anonymous listing. A market, a shared story<br />and room to grow—built with your community.</p>
          <div className="mt-10"><Apply>Bring your project to Seeds</Apply></div>
        </div>
        <div className="vision-closing-bottom">
          <div><span className="vision-closing-label">THE NEXT STEP</span><p>Tell your story <ArrowRight /> Choose your package <ArrowRight /> Review and build</p></div>
          <p>{terms.listings.map(p => `${p.name} $${p.priceUsd.toLocaleString("en-US")}`).join(" · ")}<br />Subject to review and current application terms. Trading launch planned Nov 30, 2026.</p>
        </div>
      </div>
    </div>
  );
}

export const listingSlides: DeckSlide[] = [
  { title: "Seeds · The place your community calls home", render: () => <CommunityHomeHero /> },

  { title: "Why we built Seeds", render: n => <Frame n={n} tone="vision-paper">
    <div className="vision-origin">
      <div className="vision-origin-message">
        <Kicker>Why we built Seeds / Our line in the soil</Kicker>
        <Title>Ownership shouldn’t end<br /><span>at the login screen.</span></Title>
        <div className="vision-origin-belief">
          <p className="vision-keys">“Not your keys,<br /><span>not your crypto.”</span></p>
          <p className="vision-margin-note">That should mean something<br />at the exchange, too.</p>
        </div>
      </div>
      <div className="vision-letter">
        <p className="vision-letter-lead">We didn’t build Seeds because crypto needed another exchange.</p>
        <p>We’ve paid for listings on exchanges that later failed. We’ve tied up lots of money in liquidity that was lost, too. We wanted a place for our community to feel safe — so we built an honest platform for us and communities alike.</p>
        <blockquote>Custody is the bug.<br /><span>Escrow is the fix.</span></blockquote>
        <p className="vision-signature">— The Honest.Money team</p>
      </div>
    </div>
    <Note>That is our design direction, not a claim that every current mode is custody-free. Product status is disclosed throughout this deck.</Note>
  </Frame> },

  { title: "Your coin can be everywhere. Your community can still be homeless.", render: n => <Frame n={n}>
    <Kicker>The problem isn’t simply getting listed</Kicker>
    <Title className="mt-7">Your coin can be everywhere.<br /><span>Your community can still be homeless.</span></Title>
    <div className="mt-12 space-y-5">
      <div className="vision-barrier"><span>01</span><h3>The gate before the market.</h3><p>Listing costs, market-maker demands and volume targets can put a real project on the wrong side of the door.</p></div>
      <div className="vision-barrier"><span>02</span><h3>The noise around your name.</h3><p>Open pools can include look-alikes. Your holders deserve a recognizable place to verify your official project.</p></div>
      <div className="vision-barrier"><span>03</span><h3>The people scattered between platforms.</h3><p>A buyer here. A holder there. A link somewhere else. The trade happens, but the community never quite gathers.</p></div>
    </div>
    <Note>Seeds is our answer to that fragmentation: one recognizable home for the market, the story and the people.</Note>
  </Frame> },

  { title: "A home is more than a market", render: n => <Frame n={n} tone="vision-paper vision-home-slide">
    <div className="grid h-full grid-cols-[.8fr_1.2fr] items-center gap-16">
      <div>
        <Kicker>What your coin gets on Seeds</Kicker>
        <Title className="mt-8">A home is more<br />than <span>a market.</span></Title>
        <p className="vision-lead mt-9">Your project becomes a place people can discover, understand, enter and return to.</p>
        <div className="vision-inline-proof"><Check />No required market-maker allocation</div>
        <div className="vision-inline-proof"><Check />No minimum volume requirement</div>
        <Note>Public trading is not live. Planned routing: {terms.launchProtocols.join(" + ")}. Asset support and package scope apply.</Note>
      </div>
      <div className="vision-constellation" aria-label="A Seeds coin home connects the market, project story, optional P2P onboarding and community programs">
        <svg className="vision-branches" viewBox="0 0 900 680" preserveAspectRatio="none" aria-hidden="true">
          <path className="vision-branch-root" d="M450 650 V340" />
          <path d="M450 340 C450 220 170 300 170 180 M450 340 C450 220 730 300 730 180 M450 340 C450 460 170 400 170 500 M450 340 C450 460 730 400 730 500" />
          <path className="vision-branch-leaf" d="M320 260 Q275 208 250 238 Q265 278 320 260 Z M580 260 Q625 208 650 238 Q635 278 580 260 Z M320 420 Q275 472 250 442 Q265 402 320 420 Z M580 420 Q625 472 650 442 Q635 402 580 420 Z" />
          <path className="vision-branch-roots" d="M450 580 Q420 615 355 640 M450 604 Q485 634 548 650 M450 625 L420 665" />
        </svg>
        <div className="vision-node vision-node-a"><LineChart /><span>YOUR MARKET</span><strong>Limit + market orders</strong></div>
        <div className="vision-node vision-node-b"><FileCheck /><span>YOUR STORY</span><strong>Coin page + price feed</strong></div>
        <div className="vision-node vision-node-c"><Users /><span>OPTIONAL FEATURE</span><strong>P2P marketplace</strong></div>
        <div className="vision-node vision-node-d"><MessagesSquare /><span>A SHARED LIFE</span><em>Classroom-style sessions</em><strong>Learning + gatherings</strong></div>
        <div className="vision-home-node"><Sprout /><strong>YOUR COIN</strong><span>ONE RECOGNIZABLE<br />HOME</span></div>
      </div>
    </div>
  </Frame> },

  { title: "Revolutionary is a fairer deal", render: n => <Frame n={n} tone="vision-paper vision-deal-slide">
    <Kicker>The revolutionary difference / Change the deal, not just the interface</Kicker>
    <Title className="mt-7">Revolutionary isn’t a louder exchange.<br /><span>It’s a fairer deal.</span></Title>
    <div className="mt-10 grid grid-cols-2 gap-8">
      <div className="vision-deal vision-deal-old">
        <p className="vision-deal-label">THE FAMILIAR EXCHANGE INSTINCT</p>
        <div><X /><p><strong>More power over balances.</strong>Customer assets gather inside the platform.</p></div>
        <div><X /><p><strong>A platform cut on activity.</strong>The exchange earns each time the community trades.</p></div>
        <div><X /><p><strong>A terminal, not a home.</strong>The relationship begins and ends with the order.</p></div>
      </div>
      <div className="vision-deal vision-deal-new">
        <p className="vision-deal-label">THE SEEDS DIRECTION</p>
        <div><Check /><p><strong>Savings stay separate.</strong>Only the trading pocket you choose connects to Seeds.</p></div>
        <div><Check /><p><strong>{terms.tradingFeePercent}% Seeds trading fees.</strong>Your holders don’t pay Seeds a toll to buy or sell.</p></div>
        <div><Check /><p><strong>A community around the market.</strong>Optional P2P, learning and shared programs offer more ways to take part.</p></div>
      </div>
    </div>
    <Note>Seeds is still being built. Public trading is not live; no promise of liquidity, returns, uptime or permanent availability.</Note>
  </Frame> },

  { title: "Your whole wallet was never meant to be the price of a trade", render: n => <Frame n={n}>
    <Kicker>The architecture / Make the trading pocket a deliberate choice</Kicker>
    <Title className="mt-7">Your whole wallet was never meant<br /><span>to be the price of a trade.</span></Title>
    <div className="vision-pocket-map">
      <div className="vision-pocket vision-pocket-savings"><Wallet /><span>01 / SAVINGS</span><h3>Stay outside Seeds.</h3><p>Your savings are not the exchange’s trading balance.</p><strong>UNLINKED</strong></div>
      <ArrowRight className="vision-pocket-arrow" aria-hidden="true" />
      <div className="vision-pocket"><KeyRound /><span>02 / TRADING POCKET</span><h3>You choose what connects.</h3><p>Only your selected HME Wallet trading pocket links.</p><strong>DELIBERATE ACCESS</strong></div>
      <ArrowRight className="vision-pocket-arrow" aria-hidden="true" />
      <div className="vision-pocket"><LineChart /><span>03 / SEEDS MARKET</span><h3>Trade with intention.</h3><p>Limit and market orders on your listed pair.</p><strong>PLANNED LAUNCH</strong></div>
    </div>
    <div className="vision-status-row">
      <span><LockKeyhole />2-of-2 lock <strong>{terms.lockedBalanceStatus}</strong></span>
      <span><ShieldCheck />Approve every trade <strong>{terms.approvalModeStatus}</strong></span>
      <span><KeyRound />API keys <strong>no withdrawals</strong></span>
    </div>
    <Note>Instant access temporarily gives Seeds custody of the linked pocket key. Recovery timing is unconfirmed. Self-custody does not remove software, network or trading risks.</Note>
  </Frame> },

  { title: "Zero Seeds trading fees is the business model", render: n => <Frame n={n} tone="vision-zero">
    <div className="grid flex-1 grid-cols-[.82fr_1.18fr] items-center gap-20">
      <div className="vision-zero-stat"><span>{terms.tradingFeePercent}%</span><p>SEEDS TRADING FEES</p><div>NOT A PROMOTION.<br />NOT A LIMITED-TIME OFFER.</div></div>
      <div>
        <Kicker>A business model aligned with the community</Kicker>
        <Title className="mt-8">Your holders shouldn’t<br />pay for your listing<br /><span>every time they trade.</span></Title>
        <p className="vision-lead mt-9">Coin teams fund Seeds through clear listing packages. Traders pay no Seeds trading fee.</p>
        <div className="vision-zero-rule"><HandCoins /><p>The project funds the home.<br /><strong>The community keeps the exchange’s cut.</strong></p></div>
      </div>
    </div>
    <Note>Zero Seeds trading fees ≠ zero total cost. Network and route costs may apply; P2P sellers may charge a fee disclosed before a trade opens.</Note>
  </Frame> },

  { title: "P2P · An optional way to welcome newcomers", render: n => <Frame n={n} tone="vision-p2p">
    <img src={education.url} alt="Official Seeds botanical artwork" className="vision-side-image" />
    <div className="vision-p2p-content">
      <Kicker>Optional P2P marketplace / An added community feature</Kicker>
      <Title className="mt-8">Give newcomers<br /><span>another way in.</span></Title>
      <p className="vision-lead mt-7">P2P is an optional extra—not required for your listing or market. It offers a more personal way to buy from a community member and receive crypto in your own wallet. No Seeds KYC.</p>
      <div className="vision-p2p-steps">
        <div><span>01</span><p><strong>Choose a member.</strong>See the seller’s terms and any seller fee before opening the trade.</p></div>
        <div><span>02</span><p><strong>Pay in a familiar way.</strong>Zelle, cash or bank, according to the seller’s ad.</p></div>
        <div><span>03</span><p><strong>Receive it in your wallet.</strong>The seller approves release from their own trading pocket.</p></div>
      </div>
      <Note>P2P launch planned Nov 30, 2026. Payment, fraud and trading risks remain. No Seeds KYC does not remove legal or tax obligations.</Note>
    </div>
    <p className="vision-image-caption">OPTIONAL P2P.<br />A MORE PERSONAL WAY IN.</p>
  </Frame> },

  { title: "A listing opens the door. Community gives people a reason to stay.", render: n => <Frame n={n} tone="vision-paper">
    <Kicker>The community engine / Planned ways to gather</Kicker>
    <Title className="mt-7">A listing opens the door.<br /><span>Community gives people a reason to stay.</span></Title>
    <div className="mt-12 grid grid-cols-3 gap-10">
      <Point number="01" icon={<BookOpen />} title="Learn together.">To the Moon classes put understanding before the first order. Package buying guides and AMAs help your project explain itself.</Point>
      <Point number="02" icon={<Trophy />} title="Compete together.">Proposed {terms.competitions.tradingMode} competitions ranked by {terms.competitions.scoring}—a shared challenge, not a promise of profit.</Point>
      <Point number="03" icon={<Users />} title="Grow together.">Invite tracking, agreed partnerships and ecosystem co-marketing connect your people to the wider Honest.Money circle.</Point>
    </div>
    <div className="vision-community-line"><span>DISCOVER</span><ArrowRight /><span>UNDERSTAND</span><ArrowRight /><span>PARTICIPATE</span><ArrowRight /><span>BELONG</span></div>
    <Note>Programs and contests are not live. Contest dates, eligibility and rules remain unconfirmed; coin teams fund package prizes. Reach and activity are not guaranteed.</Note>
  </Frame> },

  { title: "Choose your Seeds listing package", render: n => <Frame n={n} tone="vision-packages">
    <div className="flex items-end justify-between gap-12">
      <div><Kicker>Three packages / One clear scope</Kicker><Title className="mt-6">Choose how deep<br /><span>you want the roots to go.</span></Title></div>
      <p className="vision-package-promise"><Check />No market makers required<br /><Check />No minimum volume<br /><Check />{terms.listingPolicy.refundIfDeclinedPercent}% refund if declined</p>
    </div>
    <div className="mt-8 grid grid-cols-3 gap-8">
      {terms.listings.map((p, index) => <div key={p.name} className={`vision-package ${index === 1 ? "vision-package-featured" : ""}`}>
        <div className="vision-package-top">{p.name === "Sapling" ? <Sprout /> : p.name === "Grove" ? <TreeDeciduous /> : <Trees />}<span>0{index + 1}</span></div>
        <p className="vision-package-label">{p.label}</p>
        <h3>{p.name}</h3>
        <p className="vision-package-price">${p.priceUsd.toLocaleString("en-US")}</p>
        <ul>{p.highlights.map(h => <li key={h}><Check />{h}</li>)}</ul>
      </div>)}
    </div>
    <Note>Per coin. Safety review included in every tier. Contests are not live; coin teams fund contest prizes. Confirm current written terms; renewal is unconfirmed.</Note>
  </Frame> },

  { title: "A clear fit, clear boundaries and an honest next step", render: n => <Frame n={n} tone="vision-paper">
    <Kicker>A clear yes / A clear no / An honest next step</Kicker>
    <Title className="mt-7">We would rather be right for you<br /><span>than pretend to be right for everyone.</span></Title>
    <div className="mt-10 grid grid-cols-2 gap-10">
      <div className="vision-fit"><p>SEEDS IS FOR</p><span><Check />Real projects and small teams</span><span><Check />Holders who value ownership</span><span><Check />Communities ready to build a home</span></div>
      <div className="vision-fit vision-not"><p>SEEDS IS NOT</p><span><X />A perps, options, margin or HFT venue</span><span><X />A promise of price, volume or returns</span><span><X />A listing without a safety review</span></div>
    </div>
    <div className="vision-next-step">
      <div><span>01</span><p><strong>Tell us your story.</strong>Project details and official links.</p></div>
      <div><span>02</span><p><strong>Choose your package.</strong>Pay through NectarPay at application.</p></div>
      <div><span>03</span><p><strong>Review and build.</strong>Safety and setup come before opening.</p></div>
      <Apply>Start the conversation</Apply>
    </div>
    <Note>Not a “no rules” exchange. Declined applications receive a full refund. Review and launch timing are not guaranteed.</Note>
  </Frame> },

  { title: "Seeds · Give your community a place to belong", render: () => <Closing /> },
];
