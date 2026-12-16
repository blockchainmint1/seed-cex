/**
 * Turns an admin-written message into email blocks (pure, tested). Plain text
 * with a few marks: blank line = new paragraph, "- " = bullet, "> " = callout
 * box, "## " = small heading, **bold**, [words](https://link) and bare
 * https:// links. Nothing here is ever treated as HTML.
 */
export type Span = { text: string; bold?: true; href?: string };
export type Line = Span[];
export type Block =
  | { t: "p"; lines: Line[] }
  | { t: "ul"; items: Line[] }
  | { t: "note"; lines: Line[] }
  | { t: "h"; text: string };

const INLINE = /\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\((https:\/\/[^\s)]+)\)|(https:\/\/[^\s<>()]+[^\s<>().,!?;:])/g;

export function parseInline(text: string): Line {
  const out: Line = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ text: text.slice(last, at) });
    if (m[1] !== undefined) out.push({ text: m[1], bold: true });
    else if (m[2] !== undefined && m[3] !== undefined) out.push({ text: m[2], href: m[3] });
    else if (m[4] !== undefined) out.push({ text: m[4], href: m[4] });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

type Kind = "ul" | "note" | "h" | "p";
function kindOf(line: string): Kind {
  if (/^[-*•]\s+/.test(line)) return "ul";
  if (/^>\s?/.test(line)) return "note";
  if (/^##\s+/.test(line)) return "h";
  return "p";
}

export function parseBody(body: string): Block[] {
  const blocks: Block[] = [];
  for (const chunk of body.replace(/\r\n?/g, "\n").trim().split(/\n\s*\n/)) {
    let run: { kind: Kind; lines: string[] } | null = null;
    const flush = () => {
      if (!run) return;
      if (run.kind === "ul") blocks.push({ t: "ul", items: run.lines.map((l) => parseInline(l.replace(/^[-*•]\s+/, ""))) });
      else if (run.kind === "note") blocks.push({ t: "note", lines: run.lines.map((l) => parseInline(l.replace(/^>\s?/, ""))) });
      else if (run.kind === "p") blocks.push({ t: "p", lines: run.lines.map(parseInline) });
      run = null;
    };
    for (const raw of chunk.split("\n")) {
      const line = raw.trim();
      if (!line) continue;
      const kind = kindOf(line);
      if (kind === "h") { flush(); blocks.push({ t: "h", text: line.replace(/^##\s+/, "") }); continue; }
      if (run && run.kind === kind) run.lines.push(line);
      else { flush(); run = { kind, lines: [line] }; }
    }
    flush();
  }
  return blocks;
}

/** First plain words of the message, for the inbox preview line. */
export function previewText(blocks: Block[], max = 140): string {
  const lines = blocks.flatMap((b) => (b.t === "h" ? [b.text] : (b.t === "ul" ? b.items : b.lines).map((l) => l.map((s) => s.text).join(""))));
  return lines.join(" ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** {first} becomes the person's first name ("there" when we don't know it). */
export function personalize(text: string, fullName: string | null | undefined): string {
  const first = (fullName ?? "").trim().split(/\s+/)[0] || "there";
  return text.replace(/\{first\}/gi, first);
}
