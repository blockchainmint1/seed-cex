import { AD_SPOTS, SPOT_INFO, type AdSpot } from "./ad-rules";

export const CREATIVE_BUCKET = "seeds-creatives";
export const CREATIVE_MAX_BYTES = 2 * 1024 * 1024;
export const CREATIVE_SPECS: Record<AdSpot, { width: number; height: number; ratio: string; className: string }> = {
  home_spotlight: { width: 1200, height: 675, ratio: "16:9", className: "aspect-video" },
  markets_row: { width: 1600, height: 200, ratio: "8:1", className: "aspect-[8/1]" },
  coin_side: { width: 600, height: 600, ratio: "1:1", className: "aspect-square" },
  coin_story: { width: 1200, height: 675, ratio: "16:9", className: "aspect-video" },
  coin_banner: { width: 1600, height: 200, ratio: "8:1", className: "aspect-[8/1]" },
};

export function creativePath(raw: string): boolean {
  return /^ads\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/.test(raw);
}

/** Only bounded, non-animated PNGs. Dimensions are read from bytes, not browser claims. */
export function pngProblem(bytes: Uint8Array, spot: AdSpot): string | null {
  if (bytes.length > CREATIVE_MAX_BYTES) return "The banner must be 2 MB or smaller.";
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 45 || signature.some((v, i) => bytes[i] !== v)) return "Upload a valid static PNG.";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const spec = CREATIVE_SPECS[spot];
  let pos = 8, sawData = false, first = true;
  while (pos + 12 <= bytes.length) {
    const length = view.getUint32(pos);
    const end = pos + 12 + length;
    if (end > bytes.length) return "The PNG is incomplete.";
    const kind = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
    if (first) {
      if (kind !== "IHDR" || length !== 13) return "Upload a valid static PNG.";
      if (view.getUint32(pos + 8) !== spec.width || view.getUint32(pos + 12) !== spec.height)
        return `This spot needs exactly ${spec.width} × ${spec.height} pixels (${spec.ratio}).`;
      first = false;
    }
    if (["acTL", "fcTL", "fdAT"].includes(kind)) return "Animated banners are not accepted.";
    if (kind === "IDAT") sawData = true;
    if (kind === "IEND") return length === 0 && sawData && end === bytes.length ? null : "Upload a complete PNG without extra data.";
    pos = end;
  }
  return "The PNG is incomplete.";
}

export function creatorBrief(): string {
  return ["Seeds advertising — creator specifications", "",
    ...AD_SPOTS.map((spot) => {
      const s = CREATIVE_SPECS[spot];
      return `${SPOT_INFO[spot].label}: ${s.width} × ${s.height} px (${s.ratio}). ${SPOT_INFO[spot].where}.`;
    }), "", "Supply static PNG, JPG or WebP at the exact pixel dimensions above, maximum 2 MiB (2,097,152 bytes) per input and normalized PNG. Animation is rejected before normalization. Use 8-bit RGB/sRGB; export without custom embedded color profiles.",
    "RGB / sRGB. No animation, SVG, video, scripts, tracking pixels or external image URLs.",
    "Keep logos and essential artwork at least 5% in from each edge. Artwork scales down without cropping on phones; wide banners need minimal, large text. Supply the headline and button words separately so they remain readable on small screens.",
    "Send advertiser name (80 characters max), headline (90), optional description (200), button words (30), destination (Seeds page or HTTPS), preferred placement, coin-page target if applicable, start/end dates, and written permission to use the artwork.",
    "Seeds adds Sponsored and the advertiser name outside the artwork. Do not imitate trading controls or promise investment returns. Ecosystem projects and coins listed on Seeds only. Invited creators submit private artwork for review; only Seeds admins control live advertising.",
  ].join("\n");
}