import { createFileRoute, Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';

export const Route=createFileRoute('/advertise-invitation')({
  staticData:{sitemap:false},
  head:()=>({meta:[{title:'Private advertiser invitation — Seeds'},{name:'description',content:'Open a private Seeds advertiser invitation using your existing Seeds account.'},{property:'og:title',content:'Private advertiser invitation — Seeds'},{property:'og:description',content:'Invitation-only campaign requests inside Seeds.'},{property:'og:type',content:'website'},{name:'twitter:card',content:'summary'},{name:'robots',content:'noindex,nofollow'},{name:'referrer',content:'no-referrer'}]}),
  component:InvitationHandoff,
});
function InvitationHandoff(){
  const [ready,setReady]=useState(false),[error,setError]=useState('');
  useEffect(()=>{
    const token=new URLSearchParams(window.location.hash.slice(1)).get('invite');
    window.history.replaceState(null,'',window.location.pathname);
    if(!token||!/^[a-f0-9]{64}$/.test(token)){setError('This invitation link is incomplete. Ask Seeds for a new link.');return;}
    try{sessionStorage.setItem('seeds-advertiser-invitation',token);setReady(true);}catch{setError('Allow this site’s session storage, then open the invitation again.');}
  },[]);
  return <div className="mx-auto max-w-7xl px-5 py-10"><div className="max-w-xl space-y-5"><ShieldCheck className="size-8 text-primary"/><h1 className="text-2xl font-semibold">Your Seeds advertiser invitation</h1><p className="text-sm text-muted-foreground">Continue with the Seeds account this invitation was created for. Campaign details stay private until the invitation is verified.</p>{ready?<Button asChild><Link to="/advertise">Continue to Seeds</Link></Button>:error?<p role="alert" className="text-sm text-destructive">{error}</p>:<p className="text-sm">Preparing your invitation…</p>}</div></div>;
}