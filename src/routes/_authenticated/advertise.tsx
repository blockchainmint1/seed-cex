import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useServerFn } from '@tanstack/react-start';
import { ArrowUpRight, LockKeyhole } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { advertiserCampaigns, acceptAdvertiserInvite } from '@/lib/ads/portal/portal.functions';

export const Route=createFileRoute('/_authenticated/advertise')({staticData:{sitemap:false},head:()=>({meta:[{title:'Advertiser workspace — Seeds'},{name:'description',content:'Your private invited campaign requests and artwork review.'},{property:'og:title',content:'Advertiser workspace — Seeds'},{property:'og:description',content:'Private campaign submissions for invited Seeds advertisers.'},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary'},{name:'robots',content:'noindex,nofollow'}]}),component:AdvertiserWorkspace});
function AdvertiserWorkspace(){
  const list=useServerFn(advertiserCampaigns),accept=useServerFn(acceptAdvertiserInvite),navigate=useNavigate();const [error,setError]=useState(''),[accepting,setAccepting]=useState(false),started=useRef(false);
  const q=useQuery({queryKey:['advertiser-campaigns'],queryFn:()=>list()});
  useEffect(()=>{if(started.current)return;started.current=true;const token=sessionStorage.getItem('seeds-advertiser-invitation');if(!token)return;sessionStorage.removeItem('seeds-advertiser-invitation');setAccepting(true);void accept({data:{token}}).then(r=>navigate({to:'/advertise/$campaignId',params:{campaignId:r.id}})).catch(e=>setError(e instanceof Error?e.message:'Invitation unavailable.')).finally(()=>setAccepting(false));},[accept,navigate]);
  return <div className="mx-auto max-w-7xl space-y-6 px-5 py-8"><header className="space-y-2"><p className="flex items-center gap-2 text-xs text-muted-foreground"><LockKeyhole className="size-4"/>Private workspace</p><h1 className="text-2xl font-semibold">Advertiser requests</h1><p className="text-sm text-muted-foreground">Invited Honest Money ecosystem projects and Seeds-listed coin teams.</p></header>{accepting?<p role="status" className="text-sm">Verifying invitation…</p>:null}{error||q.error?<p role="alert" className="text-sm text-destructive">{error||'Could not load requests.'}</p>:null}
    {q.isPending?<p>Loading requests…</p>:<div className="divide-y divide-border border-y border-border">{q.data?.map(c=><div key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-5"><div className="min-w-0"><h2 className="break-words font-semibold">{c.campaign_label}</h2><p className="text-sm text-muted-foreground">{c.advertiser_name} · {c.status} · revision {c.revision}</p></div><Button asChild variant="outline"><Link to="/advertise/$campaignId" params={{campaignId:c.id}}>Open request<ArrowUpRight/></Link></Button></div>)}{!q.data?.length?<div className="py-8"><h2 className="font-semibold">No active invitations</h2><p className="mt-2 text-sm text-muted-foreground">Open the private invitation supplied by Seeds. Expired and revoked invitations cannot open campaign details.</p></div>:null}</div>}
    <Button asChild variant="ghost"><Link to="/about/ads">Artwork specifications</Link></Button>
  </div>;
}