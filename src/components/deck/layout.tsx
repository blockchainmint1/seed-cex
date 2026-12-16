import type { ReactNode } from "react";
import full from "@/assets/logo/seeds-lockup-full.png.asset.json";
import forest from "@/assets/logo/seeds-lockup-forest.png.asset.json";

export type DeckSlide = { title: string; render: (n: number) => ReactNode };
// Supplied Seeds lockups: full colour on dark slides, forest on light "paper" slides (CSS picks one).
export const Logo = ({ large = false }: { large?: boolean }) => {
  const size = large ? "h-[100px] w-auto object-contain" : "h-[48px] w-auto object-contain";
  return <><img src={full.url} alt="Seeds" className={`deck-logo-dark ${size}`} /><img src={forest.url} alt="" aria-hidden="true" className={`deck-logo-paper ${size}`} /></>;
};
export function SlideFrame({ n, total, children, listing = false, className = "", chrome }: { n: number; total: number; children: ReactNode; listing?: boolean; className?: string; chrome?: { top: string; bottom: string } }) {
  return <div className={`slide-content flex flex-col ${className}`}>
    <header className="mb-5 flex h-[52px] shrink-0 items-center justify-between"><Logo /><span className="slide-chrome text-deck-muted">{chrome ? chrome.top : listing ? "A NOTE TO COIN TEAMS · HONEST.MONEY" : "THE HONEST MONEY ECOSYSTEM"}</span></header>
    <main className="min-h-0 flex-1">{children}</main>
    <footer className="slide-chrome mt-5 flex shrink-0 justify-between border-t border-deck-line pt-4 text-deck-muted"><span>{chrome ? chrome.bottom : listing ? "SEEDS / A PLACE TO BUILD, NOT JUST BE LISTED" : "YOUR CHOICE. NO KYC. NO SEEDS TRADING FEES."}</span><span>{String(n).padStart(2, "0")} / {total}</span></footer>
  </div>;
}