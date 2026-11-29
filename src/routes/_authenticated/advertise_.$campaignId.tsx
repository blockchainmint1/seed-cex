import { createFileRoute, Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { advertiserDetail } from '@/lib/ads/portal/portal.functions';
import { CampaignEditor } from '@/components/ads/CampaignEditor';
import { Button } from '@/components/ui/button';
import { ArrowLeft } from 'lucide-react';

export const Route=createFileRoute('/_authenticated/advertise_/$campaignId')({staticData:{sitemap:false},head:()=>({meta:[{title:'Campaign request — Seeds advertiser'},{name:'description',content:'Prepare private campaign artwork, requested placements and permission evidence for Seeds review.'},{property:'og:title',content:'Campaign request — Seeds advertiser'},{property:'og:description',content:'Private artwork and campaign request review.'},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary'},{name:'robots',content:'noindex,nofollow'}]}),component:CampaignPage});
function CampaignPage(){const {campaignId}=Route.useParams(),load=useServerFn(advertiserDetail);const q=useQuery({queryKey:['advertiser-detail',campaignId],queryFn:()=>load({data:{id:campaignId}}),refetchInterval:240000});return <div className="mx-auto max-w-7xl min-w-0 space-y-6 px-5 py-8"><Button asChild variant="ghost" size="sm"><Link to="/advertise"><ArrowLeft/>All requests</Link></Button>{q.error?<p role="alert" className="text-sm text-destructive">{q.error instanceof Error?q.error.message:'Request unavailable.'}</p>:q.data?<CampaignEditor key={campaignId} detail={q.data} refresh={()=>q.refetch()}/>:<p>Loading private campaign…</p>}</div>;}