import { CREATIVE_MAX_BYTES, CREATIVE_SPECS } from "./creative-rules";
import type { AdSpot } from "./ad-rules";
import { inspectSource } from "./source-image";

/** Browser-only decode/re-encode removes metadata; animation is rejected first. */
export async function normalizeCreative(file: File, spot: AdSpot): Promise<Blob> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new Error("Choose a PNG, JPG or WebP image.");
  if (file.size > CREATIVE_MAX_BYTES) throw new Error("Choose a file that is 2 MB or smaller.");
  inspectSource(new Uint8Array(await file.arrayBuffer()), spot);
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url;
    await img.decode().catch(() => { throw new Error("This image couldn't be read. Try exporting it again."); });
    const spec = CREATIVE_SPECS[spot];
    if (img.naturalWidth !== spec.width || img.naturalHeight !== spec.height) throw new Error(`“${file.name}” is ${img.naturalWidth} × ${img.naturalHeight} pixels. This spot needs exactly ${spec.width} × ${spec.height} pixels (${spec.ratio}). Export the artwork at that size; it won't be cropped or stretched.`);
    const canvas = document.createElement("canvas"); canvas.width = spec.width; canvas.height = spec.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Your browser couldn't prepare the image.");
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => b ? resolve(b) : reject(new Error("Couldn't prepare the PNG.")), "image/png"));
    if (blob.size > CREATIVE_MAX_BYTES) throw new Error("The flattened PNG is over 2 MB. Ask the creator to simplify or optimize the artwork.");
    return blob;
  } finally { URL.revokeObjectURL(url); }
}