import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AD_SPOTS, SPOT_INFO } from "@/lib/ads/ad-rules";
import { CREATIVE_SPECS, creatorBrief } from "@/lib/ads/creative-rules";

export function CreativeSpecs() {
  function download() {
    const url = URL.createObjectURL(new Blob([creatorBrief()], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = "Seeds-banner-creator-specifications.txt"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="text-base font-semibold">Banner sizes for creators</h3>
      <Button type="button" size="sm" variant="outline" onClick={download}><Download />Download creator brief</Button>
    </div>
    <div className="overflow-x-auto"><table className="w-full text-left text-sm">
      <thead className="border-b border-border text-xs text-muted-foreground"><tr><th className="py-2 pr-4">Placement</th><th className="py-2 pr-4">Exact pixels</th><th className="py-2">Ratio</th></tr></thead>
      <tbody>{AD_SPOTS.map((spot) => <tr key={spot} className="border-b border-border/50"><td className="py-2 pr-4">{SPOT_INFO[spot].label}</td><td className="whitespace-nowrap py-2 pr-4 tabular-nums">{CREATIVE_SPECS[spot].width} × {CREATIVE_SPECS[spot].height}</td><td className="py-2 tabular-nums">{CREATIVE_SPECS[spot].ratio}</td></tr>)}</tbody>
    </table></div>
    <p className="text-sm text-muted-foreground">Static PNG, JPG or WebP · 2 MB maximum per file · RGB/sRGB · keep essential artwork 5% inside every edge. No SVG, video, outside image links or tracking code.</p>
    <p className="text-sm text-muted-foreground">Artwork scales down without cropping. Wide banners need large, minimal text. Supply headline, description, button words and destination separately; Seeds adds the Sponsored label and advertiser name outside the image.</p>
  </div>;
}