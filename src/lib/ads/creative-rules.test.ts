import { describe, expect, test } from "bun:test";
import { CREATIVE_MAX_BYTES, CREATIVE_SPECS, creativePath, pngProblem } from "./creative-rules";

function png(width: number, height: number, animated = false): Uint8Array {
  const chunk = (name: string, data: Uint8Array) => {
    const b = new Uint8Array(data.length + 12);
    new DataView(b.buffer).setUint32(0, data.length);
    b.set([...name].map((s) => s.charCodeAt(0)), 4); b.set(data, 8);
    return b;
  };
  const h = new Uint8Array(13), v = new DataView(h.buffer);
  v.setUint32(0, width); v.setUint32(4, height); h[8] = 8; h[9] = 6;
  const pieces = [new Uint8Array([137,80,78,71,13,10,26,10]), chunk("IHDR", h), ...(animated ? [chunk("acTL", new Uint8Array(8))] : []), chunk("IDAT", new Uint8Array([1])), chunk("IEND", new Uint8Array())];
  const b = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
  let offset = 0; for (const p of pieces) { b.set(p, offset); offset += p.length; } return b;
}

describe("banner specifications", () => {
  for (const [spot, width, height] of [["home_spotlight",1200,675],["markets_row",1600,200],["coin_side",600,600],["coin_story",1200,675],["coin_banner",1600,200]] as const) {
    test(`${spot} accepts only its exact dimensions`, () => {
      expect(CREATIVE_SPECS[spot].width).toBe(width); expect(CREATIVE_SPECS[spot].height).toBe(height);
      expect(pngProblem(png(width,height), spot)).toBeNull();
      expect(pngProblem(png(width+1,height), spot)).not.toBeNull();
    });
  }
  test("2 MiB upload limit", () => { expect(CREATIVE_MAX_BYTES).toBe(2097152); expect(pngProblem(new Uint8Array(2097153), "coin_side")).toContain("2 MB"); });
  test("animation is refused", () => { expect(pngProblem(png(600,600,true), "coin_side")).toContain("Animated"); });
  test("non-PNG, truncation and trailing data refused", () => {
    expect(pngProblem(new TextEncoder().encode("<svg></svg>"), "coin_side")).not.toBeNull();
    const b = png(600,600); expect(pngProblem(b.slice(0,-1), "coin_side")).not.toBeNull();
    const extra = new Uint8Array(b.length+1); extra.set(b); expect(pngProblem(extra,"coin_side")).not.toBeNull();
  });
  test("only canonical internal PNG paths", () => {
    expect(creativePath("ads/12345678-1234-1234-1234-123456789abc.png")).toBe(true);
    for (const p of ["https://evil.com/pixel.png", "ads/../secret.png", "ads/x.svg", "ads/12345678-1234-1234-1234-123456789abc.png?x=1"]) expect(creativePath(p)).toBe(false);
  });
});