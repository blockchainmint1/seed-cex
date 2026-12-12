"""Regenerate the whitepaper PDF and slide deck from the live /whitepaper page.
Run with the dev server up:  python3 scripts/whitepaper-export.py
Outputs: public/whitepaper-files/seeds-whitepaper-draft.pdf and seeds-whitepaper-deck.pptx
"""
import asyncio, re, sys
from pathlib import Path
from playwright.async_api import async_playwright
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080"
OUT = Path(__file__).resolve().parent.parent / "public" / "whitepaper-files"
OUT.mkdir(parents=True, exist_ok=True)

ISOLATE = """() => {
  const doc = document.getElementById('whitepaper-doc');
  document.body.innerHTML = '';
  document.body.appendChild(doc);
  doc.querySelectorAll('[data-export-hide], aside, details').forEach(e => e.remove());
  doc.querySelectorAll('.lg\\\\:grid').forEach(e => { e.style.display = 'block'; });
  document.documentElement.classList.remove('dark');
}"""

EXTRACT = """() => [...document.querySelectorAll('#whitepaper-doc section[id]')].map(s => ({
  title: s.querySelector('h2')?.innerText.trim() || '',
  lead: s.querySelector('h2 + div > p')?.innerText.trim() || '',
  subs: [...s.querySelectorAll('h3')].map(h => h.innerText.trim()).filter(Boolean),
  version: ''
}))"""

async def grab():
    async with async_playwright() as p:
        b = await p.chromium.launch()
        page = await b.new_page(viewport={"width": 1280, "height": 1800})
        await page.goto(f"{BASE}/whitepaper")
        await page.locator("#whitepaper-doc section#abstract").wait_for()
        sections = await page.evaluate(EXTRACT)
        version = (await page.locator("text=/Working draft \\d/").first.text_content() or "").strip()
        await page.evaluate(ISOLATE)
        await page.add_style_tag(content="@page{margin:16mm 14mm} body{background:#fff}")
        await page.emulate_media(media="print")
        await page.pdf(path=str(OUT / "seeds-whitepaper-draft.pdf"), format="A4", print_background=True)
        await b.close()
        return sections, version

def sentences(t, n=2):
    parts = re.split(r"(?<=[.!?])\s+", t)
    return " ".join(parts[:n])

GREEN, INK, PAPER, MUTED = RGBColor(0x1F,0x6B,0x3A), RGBColor(0x0E,0x1A,0x12), RGBColor(0xF7,0xF5,0xEE), RGBColor(0x55,0x60,0x58)

def deck(sections, version):
    prs = Presentation(); prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)
    blank = prs.slide_layouts[6]
    def bg(s, c):
        f = s.background.fill; f.solid(); f.fore_color.rgb = c
    def text(s, x, y, w, h, t, size, color, bold=False):
        tf = s.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h)).text_frame
        tf.word_wrap = True
        r = tf.paragraphs[0].add_run(); r.text = t
        r.font.size, r.font.bold, r.font.color.rgb, r.font.name = Pt(size), bold, color, "Manrope"
        return tf
    s = prs.slides.add_slide(blank); bg(s, INK)
    text(s, .8, 2.2, 11.5, 1.2, "Seeds Technical Whitepaper", 48, RGBColor(255,255,255), True)
    text(s, .8, 3.5, 11.5, 1, "Centralized matching. Your own wallet. Direct on-chain settlement.", 22, RGBColor(0x9F,0xE0,0xB0))
    text(s, .8, 6.3, 11.5, .5, f"{version} · Unlisted draft — not an offer or promise of returns", 12, RGBColor(0xC0,0xC8,0xC2))
    for i, sec in enumerate(sections, 1):
        s = prs.slides.add_slide(blank); bg(s, PAPER)
        bar = s.shapes.add_shape(1, 0, 0, Inches(.25), prs.slide_height); bar.fill.solid(); bar.fill.fore_color.rgb = GREEN; bar.line.fill.background()
        text(s, .8, .5, 11, .4, f"SECTION {i:02d}", 12, GREEN, True)
        text(s, .8, .9, 11.5, 1, sec["title"], 34, INK, True)
        text(s, .8, 2.1, 11.7, 1.6, sentences(sec["lead"]), 17, MUTED)
        if sec["subs"]:
            tf = text(s, .8, 3.9, 11.7, 3.2, "", 16, INK)
            for j, sub in enumerate(sec["subs"][:6]):
                para = tf.paragraphs[0] if j == 0 else tf.add_paragraph()
                r = para.add_run(); r.text = "▸  " + sub
                r.font.size, r.font.color.rgb, r.font.name = Pt(16), INK, "Manrope"
                para.space_after = Pt(6)
    s = prs.slides.add_slide(blank); bg(s, INK)
    text(s, .8, 2.6, 11.5, 1, "Read the full paper", 40, RGBColor(255,255,255), True)
    text(s, .8, 3.7, 11.5, 1, "seeds.honest.money/whitepaper · part of the honest.money ecosystem", 20, RGBColor(0x9F,0xE0,0xB0))
    prs.save(str(OUT / "seeds-whitepaper-deck.pptx"))

sections, version = asyncio.run(grab())
deck(sections, version)
print(f"{version}: {len(sections)} sections → PDF + deck ({len(sections)+2} slides)")
