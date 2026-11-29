import { useState } from 'react';
import { Monitor, Smartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SpotlightCard, MarketsSponsoredRow, CoinSideCard, CoinStory, CoinBanner } from './AdSpots';
import { SPOT_INFO, safeAdLink, type ShownAd } from '@/lib/ads/ad-rules';
import type { CampaignPayload } from '@/lib/ads/portal/rules';
import type { Asset } from '@/lib/ads/portal/portal.functions';

export function SubmissionPreview({payload,assets}: {payload:CampaignPayload;assets:Asset[]}) {
  const [mobile,setMobile]=useState(false);
  return <section className="min-w-0 space-y-4" aria-label="Placement previews">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Placement previews</h2><div className="flex gap-1" role="group" aria-label="Preview size"><Button type="button" variant={!mobile?'secondary':'ghost'} size="sm" onClick={()=>setMobile(false)} aria-pressed={!mobile}><Monitor/>Desktop</Button><Button type="button" variant={mobile?'secondary':'ghost'} size="sm" onClick={()=>setMobile(true)} aria-pressed={mobile}><Smartphone/>Mobile</Button></div></div>
    <div className={`space-y-5 ${mobile?'w-[350px] max-w-full':''}`}>
      {payload.placements.map(p=>{
        const asset=assets.find(a=>a.id===p.asset_id);
        const ad:ShownAd={id:`preview-${p.spot}`,spot:p.spot,advertiser:payload.advertiser||'Advertiser',advertiser_kind:'ecosystem',title:payload.headline||'Headline',body:payload.description,cta_label:payload.cta||'Learn more',link:safeAdLink(payload.destination)??'/',coin_slug:p.coin_slug,accent:'forest',starts_at:'2026-01-01T00:00:00Z',ends_at:null,house:false,...(asset?{image_path:'ads/00000000-0000-4000-8000-000000000001.png',image_preview:asset.preview}:{})};
        return <div key={p.spot} className="min-w-0 space-y-2"><p className="text-xs text-muted-foreground">{SPOT_INFO[p.spot].label}{p.coin_slug?` · ${p.coin_slug}`:''}</p><div className="pointer-events-none min-w-0" aria-label={`${SPOT_INFO[p.spot].label} preview`}>
          {p.spot==='home_spotlight'?<div className={mobile?'':'max-w-sm'}><SpotlightCard ad={ad}/></div>:p.spot==='markets_row'?<table className="w-full table-fixed"><tbody><MarketsSponsoredRow ad={ad} colSpan={1}/></tbody></table>:p.spot==='coin_side'?<div className="max-w-[300px]"><CoinSideCard ad={ad}/></div>:p.spot==='coin_story'?<ul><CoinStory ad={ad}/></ul>:<CoinBanner ad={ad}/>}
        </div></div>;
      })}
      {!payload.placements.length?<p className="text-sm text-muted-foreground">No placements selected.</p>:null}
    </div>
  </section>;
}