import { CREATIVE_MAX_BYTES, CREATIVE_SPECS } from './creative-rules';
import type { AdSpot } from './ad-rules';

export type ImageInfo = { width: number; height: number; mime: 'image/png' | 'image/jpeg' | 'image/webp' };
const text = (b: Uint8Array, start: number, n: number) => String.fromCharCode(...b.subarray(start, start + n));
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of b) { c ^= byte; for (let j = 0; j < 8; j++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0); }
  return (c ^ 0xffffffff) >>> 0;
}

/** Inspect before any decoder allocation. Never silently flatten animation. */
export function inspectSource(b: Uint8Array, spot: AdSpot): ImageInfo {
  if (!b.length || b.length > CREATIVE_MAX_BYTES) throw new Error('Each input must be at most 2 MiB (2,097,152 bytes).');
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let width = 0, height = 0, mime: ImageInfo['mime'];
  const malformed = () => { throw new Error('Malformed image. Export a static RGB/sRGB PNG, JPG or WebP again.'); };
  if (b[0] === 137 && text(b, 1, 7) === 'PNG\r\n\u001a\n') {
    mime = 'image/png'; let p = 8, sawData = false, ended = false;
    while (p + 12 <= b.length) {
      const n = v.getUint32(p), end = p + 12 + n, kind = text(b, p + 4, 4);
      if (end > b.length || crc32(b.subarray(p + 4, end - 4)) !== v.getUint32(end - 4)) malformed();
      if (['acTL', 'fcTL', 'fdAT'].includes(kind)) throw new Error('Animated artwork is not accepted. Export one static image.');
      if (kind === 'iCCP') throw new Error('Export in sRGB without an embedded custom color profile.');
      if (p === 8) {
        if (kind !== 'IHDR' || n !== 13 || b[p + 16] !== 8 || ![2, 6].includes(b[p + 17] ?? -1)) throw new Error('Use an 8-bit RGB/sRGB PNG, not indexed or grayscale.');
        width = v.getUint32(p + 8); height = v.getUint32(p + 12);
      } else if (kind === 'IHDR') malformed();
      if (kind === 'IDAT') sawData = true;
      if (kind === 'IEND') { if (n !== 0 || !sawData || end !== b.length) malformed(); ended = true; break; }
      p = end;
    }
    if (!ended) malformed();
  } else if (b[0] === 255 && b[1] === 216) {
    mime = 'image/jpeg'; let p = 2, frames = 0, ended = false;
    while (p < b.length) {
      if (b[p++] !== 255) malformed();
      while (b[p] === 255) p++;
      const marker = b[p++];
      if (marker === 217) { ended = p === b.length; break; }
      if (marker === 0 || marker === undefined || marker === 216) malformed();
      if (p + 2 > b.length) malformed();
      const n = v.getUint16(p), end = p + n;
      if (n < 2 || end > b.length) malformed();
      if (marker === 226 && text(b, p + 2, 11) === 'ICC_PROFILE') throw new Error('Export in sRGB without an embedded custom color profile.');
      if ([192,193,194].includes(marker ?? -1)) {
        if (n < 8 || b[p + 2] !== 8 || b[p + 7] !== 3) throw new Error('Use an 8-bit RGB JPG, not CMYK or grayscale.');
        height = v.getUint16(p + 3); width = v.getUint16(p + 5); frames++;
      }
      p = end;
      if (marker === 218) {
        while (p < b.length - 1) {
          if (b[p] === 255 && b[p + 1] !== 0 && b[p + 1] !== 255 && !((b[p + 1] ?? 0) >= 208 && (b[p + 1] ?? 0) <= 215)) break;
          p++;
        }
      }
    }
    if (!ended || frames !== 1) malformed();
  } else if (text(b, 0, 4) === 'RIFF' && text(b, 8, 4) === 'WEBP') {
    mime = 'image/webp'; if (b.length < 30 || v.getUint32(4, true) + 8 !== b.length) malformed();
    let p = 12, streams = 0;
    const u24 = (at: number) => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8) | ((b[at + 2] ?? 0) << 16);
    while (p + 8 <= b.length) {
      const kind = text(b, p, 4), n = v.getUint32(p + 4, true), d = p + 8, end = d + n + (n % 2);
      if (end > b.length) malformed();
      if (kind === 'ANIM' || kind === 'ANMF' || (kind === 'VP8X' && ((b[d] ?? 0) & 2))) throw new Error('Animated artwork is not accepted. Export one static image.');
      if (kind === 'ICCP' || (kind === 'VP8X' && ((b[d] ?? 0) & 32))) throw new Error('Export in sRGB without an embedded custom color profile.');
      if (kind === 'VP8 ') { if (n < 10 || text(b, d + 3, 3) !== '\u009d\u0001*') malformed(); width = v.getUint16(d + 6, true) & 16383; height = v.getUint16(d + 8, true) & 16383; streams++; }
      if (kind === 'VP8L') { if (n < 5 || b[d] !== 47) malformed(); const bits = v.getUint32(d + 1, true); width = (bits & 16383) + 1; height = ((bits >>> 14) & 16383) + 1; streams++; }
      if (kind === 'VP8X' && n !== 10) malformed();
      if (kind === 'VP8X') { const w = u24(d + 4) + 1, h = u24(d + 7) + 1; const spec = CREATIVE_SPECS[spot]; if (w !== spec.width || h !== spec.height) throw new Error(`This spot needs exactly ${spec.width} × ${spec.height} pixels.`); }
      p = end;
    }
    if (p !== b.length || streams !== 1) malformed();
  } else throw new Error('Only static PNG, JPG and WebP files are accepted. SVG, video and scripts are not artwork.');
  const spec = CREATIVE_SPECS[spot];
  if (width !== spec.width || height !== spec.height) throw new Error(`Image is ${width} × ${height} pixels; this spot needs exactly ${spec.width} × ${spec.height} (${spec.ratio}). No cropping or resizing.`);
  return { width, height, mime };
}