"""Regenerate the P2P overview PDF and the P2P deck PDF from the live pages.
Run with the dev server up:  python3 scripts/p2p-export.py
Outputs: public/p2p-files/seeds-p2p-overview.pdf and seeds-p2p-deck.pdf
Both pages read src/lib/p2p-guide.ts, so rerun this after any edit there or to the slides.
"""
import asyncio, sys
from pathlib import Path
from playwright.async_api import async_playwright, expect

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080"
OUT = Path(__file__).resolve().parent.parent / "public" / "p2p-files"
OUT.mkdir(parents=True, exist_ok=True)

ISOLATE = """(id) => {
  const doc = document.getElementById(id);
  document.body.innerHTML = '';
  document.body.appendChild(doc);
  doc.querySelectorAll('[data-export-hide]').forEach(e => e.remove());
  document.documentElement.classList.remove('dark');
  document.documentElement.style.scrollbarGutter = 'auto';
}"""

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        page = await b.new_page(viewport={"width": 1280, "height": 1800})
        # The PDF is the light (Warm Ivory) version; the site's own theme script reads this.
        await page.add_init_script("try{localStorage.setItem('seeds-theme','light')}catch(e){}")
        await page.goto(f"{BASE}/p2p/overview")
        await expect(page.locator("#p2p-doc h1")).to_be_visible()
        await page.evaluate(ISOLATE, "p2p-doc")
        await page.add_style_tag(content="""
          @page{size:A4;margin:0}
          html,body{background:#fff8e8!important;margin:0}
          #p2p-doc>section{padding-left:14mm;padding-right:14mm;break-inside:avoid-page}
          #p2p-doc>section:not(.dark){margin-top:0;padding-top:11mm}
          #p2p-doc>section.dark:first-child{min-height:273mm;padding:26mm 14mm;display:flex;flex-direction:column;justify-content:center}
          #p2p-doc>section.dark:last-child{margin:12mm 14mm 0;padding:16mm 12mm}
          #p2p-doc header{break-inside:avoid;break-after:avoid}
        """)
        await page.emulate_media(media="print")
        await page.evaluate("document.fonts.ready")
        await page.pdf(path=str(OUT / "seeds-p2p-overview.pdf"), format="A4", print_background=True, margin={"top": "12mm", "bottom": "12mm", "left": "0", "right": "0"})

        deck = await b.new_page(viewport={"width": 1920, "height": 1080})
        await deck.goto(f"{BASE}/p2p/deck?print=1")
        await expect(deck.locator("#p2p-deck-print .p2p-print-slide").first).to_be_visible()
        n = await deck.locator("#p2p-deck-print .p2p-print-slide").count()
        await deck.evaluate(ISOLATE, "p2p-deck-print")
        await deck.add_style_tag(content="@page{size:1920px 1080px;margin:0} html,body{margin:0;padding:0;background:#002419!important} *{animation:none!important;transition:none!important}")
        await deck.emulate_media(media="print")
        await deck.evaluate("document.fonts.ready")
        await deck.evaluate("Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })))")
        await deck.pdf(path=str(OUT / "seeds-p2p-deck.pdf"), width="1920px", height="1080px", print_background=True)
        await b.close()
        print(f"overview PDF + deck PDF ({n} slides) → {OUT}")

asyncio.run(main())
