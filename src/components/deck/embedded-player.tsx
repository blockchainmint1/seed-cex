import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Download, Maximize, Minimize } from "lucide-react";
import type { DeckSlide } from "./layout";

/** The deck inside a page: a 16:9 box that scales the fixed 1920×1080 slides, with its own controls. */
export function EmbeddedDeck({ slides, pdfUrl, pdfName, label }: { slides: DeckSlide[]; pdfUrl?: string; pdfName?: string; label: string }) {
  const [i, setI] = useState(0);
  const [scale, setScale] = useState(0);
  const [full, setFull] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const touch = useRef(0);
  const go = (d: number) => setI(n => Math.min(slides.length - 1, Math.max(0, n + d)));

  useEffect(() => {
    const fit = () => { const el = box.current; if (el) setScale(Math.min(el.clientWidth / 1920, el.clientHeight / 1080)); };
    fit();
    const ro = new ResizeObserver(fit);
    if (box.current) ro.observe(box.current);
    const onFs = () => { setFull(document.fullscreenElement === wrap.current); fit(); };
    document.addEventListener("fullscreenchange", onFs);
    return () => { ro.disconnect(); document.removeEventListener("fullscreenchange", onFs); };
  }, []);

  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void wrap.current?.requestFullscreen?.();
  };

  return (
    <div
      ref={wrap}
      role="region"
      aria-roledescription="slide deck"
      aria-label={label}
      tabIndex={0}
      onKeyDown={e => {
        if (["ArrowRight", "PageDown"].includes(e.key)) { e.preventDefault(); go(1); }
        if (["ArrowLeft", "PageUp"].includes(e.key)) { e.preventDefault(); go(-1); }
      }}
      className={`deck-theme flex flex-col overflow-hidden bg-deck-bg text-deck-ink outline-hidden focus-visible:ring-2 focus-visible:ring-primary ${full ? "h-dvh w-full" : "rounded-2xl border border-border"}`}
    >
      <div
        ref={box}
        className={`relative w-full overflow-hidden ${full ? "flex-1" : "aspect-video"}`}
        onTouchStart={e => { touch.current = e.touches[0]?.clientX ?? 0; }}
        onTouchEnd={e => { const dx = (e.changedTouches[0]?.clientX ?? 0) - touch.current; if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1); }}
      >
        <div data-slide-canvas className="absolute left-1/2 top-1/2 -ml-[960px] -mt-[540px] h-[1080px] w-[1920px]" style={{ transform: `scale(${scale})`, visibility: scale ? "visible" : "hidden" }}>
          {slides[i]?.render(i + 1)}
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-deck-line px-3 py-2 text-sm text-deck-muted">
        <div className="flex items-center gap-1">
          <button type="button" aria-label="Previous slide" disabled={i === 0} onClick={() => go(-1)} className="flex size-9 items-center justify-center rounded-md hover:bg-deck-surface disabled:opacity-40"><ArrowLeft className="size-4" /></button>
          <span aria-live="polite" className="w-14 text-center font-mono text-xs">{i + 1} / {slides.length}</span>
          <button type="button" aria-label="Next slide" disabled={i === slides.length - 1} onClick={() => go(1)} className="flex size-9 items-center justify-center rounded-md hover:bg-deck-surface disabled:opacity-40"><ArrowRight className="size-4" /></button>
        </div>
        <div className="flex items-center gap-1">
          {pdfUrl && (
            <a href={pdfUrl} download={pdfName} className="flex h-9 items-center gap-2 rounded-md px-3 font-medium text-deck-ink hover:bg-deck-surface">
              <Download className="size-4" /><span className="hidden sm:inline">Download PDF</span>
            </a>
          )}
          <button type="button" aria-label={full ? "Exit full screen" : "Full screen"} onClick={toggleFull} className="flex h-9 items-center gap-2 rounded-md px-3 font-medium text-deck-ink hover:bg-deck-surface">
            {full ? <Minimize className="size-4" /> : <Maximize className="size-4" />}<span className="hidden sm:inline">{full ? "Exit full screen" : "Full screen"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
