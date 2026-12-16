import type { ReactNode } from "react";
import { BadgeCheck, Check, Eye, Minus, Plus, ShieldCheck, X } from "lucide-react";
import { Logo, SlideFrame, type DeckSlide } from "./layout";
import {
  P2P_APP_EXAMPLE, P2P_APP_POINTS, P2P_BUYER_POINTS, P2P_DISPUTE_STEPS, P2P_EMERGENCY, P2P_HEADLINE_FACTS, P2P_PROTECTIONS,
  P2P_SCORE, P2P_SELLER_CONTROLS, P2P_STEPS, P2P_STRAIGHT_TALK, P2P_WHY,
} from "@/lib/p2p-guide";

/** The Seeds P2P deck: same 1920×1080 frame and tokens as the listing deck, text from src/lib/p2p-guide.ts. */
const CHROME = { top: "SEEDS P2P · HONEST.MONEY", bottom: "NO CUSTODY. NO SEEDS FEE. THE SELLER APPROVES EVERY RELEASE." };

const Kicker = ({ children }: { children: ReactNode }) => <p className="vision-kicker">{children}</p>;
const Title = ({ children, className = "" }: { children: ReactNode; className?: string }) => <h2 className={`vision-title ${className}`}>{children}</h2>;
const Note = ({ children }: { children: ReactNode }) => <p className="vision-note">{children}</p>;

function Frame({ n, children, tone = "" }: { n: number; children: ReactNode; tone?: string }) {
  return <SlideFrame n={n} total={p2pSlides.length} chrome={CHROME} className={`vision-slide ${tone}`}>{children}</SlideFrame>;
}

function Cover() {
  return (
    <div className="slide-content vision-slide vision-cover !p-0">
      <div className="vision-cover-orbit" aria-hidden="true" />
      <div className="relative flex h-full flex-col p-[80px_100px_60px]">
        <div className="flex self-start"><Logo large /></div>
        <div className="my-auto max-w-[1500px]">
          <Kicker>Seeds P2P / The marketplace overview</Kicker>
          <h1 className="vision-cover-title">Buy and sell crypto<br />with <span>real people.</span></h1>
          <p className="vision-cover-subtitle max-w-[1250px]">You pay the seller directly. The coins come straight from the seller's own pocket. Seeds never holds either.</p>
        </div>
        <div className="vision-cover-footer"><span>SEEDS.HONEST.MONEY/P2P</span><span>PART OF THE HONEST.MONEY ECOSYSTEM</span></div>
      </div>
    </div>
  );
}

function Closing() {
  return (
    <div className="slide-content vision-slide vision-cover !p-0">
      <div className="vision-cover-orbit" aria-hidden="true" />
      <div className="relative flex h-full flex-col p-[80px_100px_60px]">
        <div className="flex self-start"><Logo large /></div>
        <div className="my-auto max-w-[1560px]">
          <Kicker>Start today</Kicker>
          <h2 className="vision-closing-title">Find a seller.<br />Pay them.<br /><span className="text-deck-leaf">Get your coins.</span></h2>
          <p className="vision-closing-copy">Browse live offers at <b className="text-deck-ink">seeds.honest.money/p2p</b></p>
        </div>
        <div className="vision-cover-footer"><span>NOT AN OFFER OR A PROMISE OF RETURNS. SEEDS IS IN BETA.</span><span>PART OF THE HONEST.MONEY ECOSYSTEM</span></div>
      </div>
    </div>
  );
}

export const p2pSlides: DeckSlide[] = [
  { title: "Seeds P2P · Buy and sell crypto with real people", render: () => <Cover /> },

  { title: "Why P2P", render: n => <Frame n={n}>
    <Kicker>Why P2P</Kicker>
    <Title className="mt-7">Getting into crypto should not mean<br /><span>handing your money to a middleman.</span></Title>
    <div className="mt-12 grid grid-cols-3 gap-8">
      {P2P_WHY.map((p, i) => <div key={p.title} className="p2p-card"><span>0{i + 1}</span><h3>{p.title}</h3><p>{p.body}</p></div>)}
    </div>
  </Frame> },

  { title: "Seeds P2P at a glance", render: n => <Frame n={n} tone="vision-paper">
    <Kicker>At a glance</Kicker>
    <Title className="mt-7">One person pays another.<br /><span>Seeds supplies the proof.</span></Title>
    <div className="mt-14 grid grid-cols-4 gap-8">
      {P2P_HEADLINE_FACTS.map(f => <div key={f.label} className="p2p-stat"><strong>{f.value}</strong><span>{f.label}</span></div>)}
    </div>
    <Note>A seller may charge their own fee, shown before a trade opens. Each blockchain charges its own network fee.</Note>
  </Frame> },

  { title: "One trade, five steps", render: n => <Frame n={n}>
    <Kicker>How a trade works</Kicker>
    <Title className="mt-6">One trade, <span>five steps.</span></Title>
    <div className="mt-9 space-y-3">
      {P2P_STEPS.map((s, i) => <div key={s.title} className="p2p-step"><span>0{i + 1}</span><h3>{s.title}</h3><p>{s.body}</p></div>)}
    </div>
  </Frame> },

  { title: "What protects a trade", render: n => <Frame n={n} tone="vision-paper">
    <Kicker>What protects a trade</Kicker>
    <Title className="mt-7">Built so nobody has to<br /><span>take anyone's word.</span></Title>
    <div className="mt-10 grid grid-cols-3 gap-8">
      {P2P_PROTECTIONS.slice(0, 3).map((p, i) => {
        const Icon = [BadgeCheck, Eye, ShieldCheck][i] ?? ShieldCheck;
        return <div key={p.title} className="p2p-card"><Icon aria-hidden="true" /><h3>{p.title}</h3><p>{p.body}</p></div>;
      })}
    </div>
    <div className="p2p-chips">{P2P_PROTECTIONS.slice(3).map(p => <span key={p.title}><Check aria-hidden="true" />{p.title}</span>)}</div>
  </Frame> },

  { title: "For buyers", render: n => <Frame n={n}>
    <div className="grid h-full grid-cols-[.72fr_1.28fr] items-center gap-20">
      <div>
        <Kicker>For buyers</Kicker>
        <Title className="mt-7">Know<br />before<br /><span>you pay.</span></Title>
      </div>
      <div className="space-y-7">
        {P2P_BUYER_POINTS.map(t => <div key={t} className="p2p-row"><Check aria-hidden="true" /><p>{t}</p></div>)}
      </div>
    </div>
  </Frame> },

  { title: "For sellers", render: n => <Frame n={n} tone="vision-paper">
    <Kicker>For sellers</Kicker>
    <Title className="mt-6">Your shop, <span>your rules.</span></Title>
    <div className="mt-9 grid grid-cols-3 gap-6">
      {P2P_SELLER_CONTROLS.map(p => <div key={p.title} className="p2p-card p2p-card-tight"><h3>{p.title}</h3><p>{p.body}</p></div>)}
    </div>
    <Note>Buyers see “funds verified”, never your balance.</Note>
  </Frame> },

  { title: "Reputation", render: n => <Frame n={n}>
    <div className="grid h-full grid-cols-[.9fr_1.1fr] items-center gap-20">
      <div>
        <Kicker>Reputation</Kicker>
        <p className="p2p-score">0<span>–</span>100</p>
        <p className="vision-lead mt-4">{P2P_SCORE.intro}</p>
      </div>
      <div className="space-y-10">
        <div>
          <p className="slide-chrome mb-5 text-deck-leaf">RAISES A SCORE</p>
          <div className="space-y-4">{P2P_SCORE.raises.map(t => <div key={t} className="p2p-row"><Plus aria-hidden="true" /><p>{t}</p></div>)}</div>
        </div>
        <div>
          <p className="slide-chrome mb-5 text-deck-copper">LOWERS A SCORE</p>
          <div className="space-y-4">{P2P_SCORE.lowers.map(t => <div key={t} className="p2p-row p2p-row-warn"><Minus aria-hidden="true" /><p>{t}</p></div>)}</div>
        </div>
      </div>
    </div>
  </Frame> },

  { title: "Disputes", render: n => <Frame n={n} tone="vision-paper">
    <Kicker>When a trade goes wrong</Kicker>
    <Title className="mt-6">Judged by traders. <span>Settled by Seeds.</span></Title>
    <div className="mt-9 grid grid-cols-3 gap-8">
      {P2P_DISPUTE_STEPS.map((p, i) => <div key={p.title} className="p2p-card"><span>0{i + 1}</span><h3>{p.title}</h3><p>{p.body}</p></div>)}
    </div>
    <Note>{P2P_EMERGENCY}</Note>
  </Frame> },

  { title: "Open to any app", render: n => <Frame n={n}>
    <Kicker>For wallets, shops and communities</Kicker>
    <Title className="mt-6">Open to any app. <span>No sign-up.</span></Title>
    <div className="mt-9 grid grid-cols-2 gap-7">
      {P2P_APP_POINTS.map(p => <div key={p.title} className="p2p-card p2p-card-tight"><h3>{p.title}</h3><p>{p.body}</p></div>)}
    </div>
    <Note>{P2P_APP_EXAMPLE}</Note>
  </Frame> },

  { title: "Straight talk", render: n => <Frame n={n} tone="vision-paper">
    <Kicker>Straight talk</Kicker>
    <Title className="mt-6">What Seeds P2P <span>does not do.</span></Title>
    <div className="mt-12 grid grid-cols-2 gap-x-16 gap-y-9">
      {P2P_STRAIGHT_TALK.map(t => <div key={t} className="p2p-row p2p-row-warn"><X aria-hidden="true" /><p>{t}</p></div>)}
    </div>
  </Frame> },

  { title: "Find a seller. Pay them. Get your coins.", render: () => <Closing /> },
];
