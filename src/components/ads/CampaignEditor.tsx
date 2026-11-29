import { useState, type ReactNode } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { Upload, Save, Send, CheckCircle2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from '@/components/ui/select';
import { CREATIVE_SPECS } from '@/lib/ads/creative-rules';
import { inspectSource } from '@/lib/ads/source-image';
import { AD_SPOTS, SPOT_INFO, type AdSpot } from '@/lib/ads/ad-rules';
import { THOR_MARKETS } from '@/lib/markets/thor-markets';
import { payloadSchema, submissionProblem, editable, type CampaignPayload } from '@/lib/ads/portal/rules';
import { saveSubmission, uploadSubmissionArt, type CampaignDetail } from '@/lib/ads/portal/portal.functions';
import { SubmissionPreview } from './SubmissionPreview';
import { CreativeSpecs } from './CreativeSpecs';

function Field({label,children}:{label:string;children:ReactNode}) { return <label className="grid min-w-0 gap-1.5 text-sm"><span className="font-medium">{label}</span>{children}</label>; }
const dateValue=(s:string)=>s.slice(0,16);
export function CampaignEditor({detail,refresh}:{detail:CampaignDetail;refresh:()=>Promise<unknown>}) {
  const [p,setP]=useState<CampaignPayload>(detail.payload),[busy,setBusy]=useState(false),[error,setError]=useState(''),[receipt,setReceipt]=useState(''),[final,setFinal]=useState(false);
  const [uploadErrors,setUploadErrors]=useState<Record<string,string>>({}),[fileInfo,setFileInfo]=useState<Record<string,string>>({});
  const save=useServerFn(saveSubmission),upload=useServerFn(uploadSubmissionArt);
  const canEdit=editable(detail.campaign.status);
  const update=<K extends keyof CampaignPayload>(key:K,value:CampaignPayload[K])=>{setP(x=>({...x,[key]:value}));setFinal(false);setReceipt('');};
  async function send(action:'Save draft'|'Submit'|'Cancelled') {
    setError('');setReceipt('');
    try {
      const payload=payloadSchema.parse(p);if(action==='Submit'){const problem=submissionProblem(payload);if(problem)throw new Error(problem);if(!final)throw new Error('Confirm the final review.');}
      setBusy(true);const result=await save({data:{id:detail.campaign.id,revision:detail.campaign.revision,action,payload,final_review:final}});
      await refresh();setReceipt(action==='Submit'?`Received · revision ${result.revision}. Seeds will review your request; this is not acceptance or a booking.`:action==='Cancelled'?'Request cancelled.':'Private draft saved.');
    }catch(e){setError(e instanceof Error?e.message:'Could not save request.');}finally{setBusy(false);}
  }
  async function pick(file:File|undefined,spot:AdSpot,key:string,reuse:boolean) {
    if(!file)return;setUploadErrors(x=>({...x,[key]:''}));setFileInfo(x=>({...x,[key]:`${file.name} · ${file.size.toLocaleString()} bytes`}));
    try {
      const info=inspectSource(new Uint8Array(await file.arrayBuffer()),spot);
      if(info.mime!==file.type)throw new Error('The file type does not match its contents.');
      setFileInfo(x=>({...x,[key]:`${file.name} · ${info.width} × ${info.height} · ${file.size.toLocaleString()} bytes`}));
      setBusy(true);const form=new FormData();form.set('campaign_id',detail.campaign.id);form.set('spot',spot);form.set('file',file);
      const result=await upload({data:form});await refresh();const spec=CREATIVE_SPECS[spot];
      setP(x=>({...x,placements:x.placements.map(y=>((reuse&&CREATIVE_SPECS[y.spot].width===spec.width&&CREATIVE_SPECS[y.spot].height===spec.height)||y.spot===spot)?{...y,asset_id:result.id}:y)}));setFinal(false);
    }catch(e){setUploadErrors(x=>({...x,[key]:e instanceof Error?e.message:'Upload failed.'}));}finally{setBusy(false);}
  }
  function uploader(spot:AdSpot,key:string,reuse:boolean) {
    const spec=CREATIVE_SPECS[spot];
    return <div className="min-w-0 space-y-2"><label className="block"><span className="mb-2 block text-xs text-muted-foreground">{spec.width} × {spec.height} · {spec.ratio} · ≤ 2 MiB</span><span className="inline-flex items-center gap-2 rounded-lg border border-input px-3 py-2 text-sm"><Upload className="size-4"/>Choose artwork</span><input aria-label={`Upload ${key}`} type="file" accept="image/png,image/jpeg,image/webp" disabled={busy||!canEdit} className="sr-only" onChange={e=>{void pick(e.target.files?.[0],spot,key,reuse);e.target.value='';}}/></label>{fileInfo[key]?<p className="break-all text-xs text-muted-foreground">{fileInfo[key]}</p>:null}{uploadErrors[key]?<p role="alert" className="text-sm text-destructive">{uploadErrors[key]}</p>:null}</div>;
  }
  return <div className="min-w-0 space-y-8">
    <header className="space-y-2"><div className="flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-semibold">{detail.campaign.campaign_label}</h1><span className="rounded-full border border-border px-3 py-1 text-xs">{detail.campaign.status} · revision {detail.campaign.revision}</span></div><p className="text-sm text-muted-foreground">{detail.campaign.advertiser_name} · Private campaign request</p>{detail.campaign.review_note?<div className="border-l-2 border-warning pl-3 text-sm"><strong>Seeds review</strong><p className="break-words">{(()=>{try{return JSON.parse(detail.campaign.review_note).note||detail.campaign.review_note;}catch{return detail.campaign.review_note;}})()}</p></div>:null}</header>
    <fieldset disabled={busy||!canEdit} className="grid min-w-0 gap-4 sm:grid-cols-2">
      <Field label="Advertiser name · 80 max"><Input value={p.advertiser} maxLength={80} onChange={e=>update('advertiser',e.target.value)}/></Field><Field label="Headline · 90 max"><Input value={p.headline} maxLength={90} onChange={e=>update('headline',e.target.value)}/></Field>
      <Field label="Description · optional, 200 max"><Textarea value={p.description} maxLength={200} onChange={e=>update('description',e.target.value)}/></Field><div className="space-y-4"><Field label="Button words · 30 max"><Input value={p.cta} maxLength={30} onChange={e=>update('cta',e.target.value)}/></Field><Field label="Destination · Seeds page or HTTPS"><Input value={p.destination} maxLength={500} placeholder="/list or https://…" onChange={e=>update('destination',e.target.value)}/></Field></div>
      <Field label="Requested start · UTC"><Input type="datetime-local" value={dateValue(p.starts_at)} onChange={e=>update('starts_at',e.target.value?`${e.target.value}:00Z`:'')}/></Field><Field label="Requested end · UTC"><Input type="datetime-local" value={dateValue(p.ends_at)} onChange={e=>update('ends_at',e.target.value?`${e.target.value}:00Z`:'')}/></Field><p className="text-xs text-muted-foreground sm:col-span-2">Dates use UTC (Coordinated Universal Time). Requests are not confirmed bookings.</p>
    </fieldset>
    <section className="space-y-4 border-t border-border pt-6"><h2 className="text-lg font-semibold">Requested placements</h2><div className="space-y-4">{AD_SPOTS.map(spot=>{
      const selected=p.placements.find(x=>x.spot===spot),spec=CREATIVE_SPECS[spot];
      return <div key={spot} className="min-w-0 border-b border-border pb-4"><label className="flex items-start gap-3"><Checkbox disabled={busy||!canEdit} checked={!!selected} onCheckedChange={checked=>update('placements',checked?[...p.placements,{spot,coin_slug:SPOT_INFO[spot].coinTargeted?(THOR_MARKETS[0]?.slug??null):null,asset_id:null}]:p.placements.filter(x=>x.spot!==spot))}/><span><strong className="text-sm">{SPOT_INFO[spot].label}</strong><span className="mt-1 block text-xs text-muted-foreground">{spec.width} × {spec.height} · {SPOT_INFO[spot].where}</span></span></label>
      {selected?<div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2">{SPOT_INFO[spot].coinTargeted?<Select disabled={busy||!canEdit} value={selected.coin_slug??''} onValueChange={v=>update('placements',p.placements.map(x=>x.spot===spot?{...x,coin_slug:v}:x))}><SelectTrigger aria-label={`${SPOT_INFO[spot].label} coin page`}><SelectValue placeholder="Coin page"/></SelectTrigger><SelectContent>{THOR_MARKETS.map(m=><SelectItem value={m.slug} key={m.slug}>{m.base} — {m.name}</SelectItem>)}</SelectContent></Select>:null}
        <Select disabled={busy||!canEdit} value={selected.asset_id??'none'} onValueChange={v=>update('placements',p.placements.map(x=>x.spot===spot?{...x,asset_id:v==='none'?null:v}:x))}><SelectTrigger aria-label={`${SPOT_INFO[spot].label} artwork`}><SelectValue/></SelectTrigger><SelectContent><SelectItem value="none">Choose matching artwork</SelectItem>{detail.assets.filter(a=>a.width===spec.width&&a.height===spec.height).map(a=><SelectItem key={a.id} value={a.id}>{a.filename}</SelectItem>)}</SelectContent></Select>
        <details className="sm:col-span-2"><summary className="cursor-pointer text-xs text-muted-foreground">Optional artwork override for this placement</summary><div className="mt-2">{uploader(spot,spot,false)}</div></details>
      </div>:null}</div>;
    })}</div></section>
    <section className="space-y-4"><h2 className="text-lg font-semibold">Reusable artwork</h2><div className="grid gap-5 md:grid-cols-3">{uploader('home_spotlight','16:9',true)}{uploader('markets_row','8:1',true)}{uploader('coin_side','1:1',true)}</div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{detail.assets.map(a=><div key={a.id} className="min-w-0 rounded-lg border border-border p-3"><img src={a.preview} alt={a.filename} width={a.width} height={a.height} className="h-28 w-full object-contain"/><p className="mt-2 break-all text-xs font-medium">{a.filename}</p><p className="text-xs text-muted-foreground">{a.width} × {a.height} · {a.input_bytes.toLocaleString()} input bytes<br/>{a.output_bytes.toLocaleString()} normalized bytes · static PNG</p></div>)}</div>
    </section>
    <SubmissionPreview payload={p} assets={detail.assets}/>
    <section className="space-y-4 border-t border-border pt-6"><h2 className="text-lg font-semibold">Permission and final review</h2><Field label="Written permission identifying these images and your authority to submit them"><Textarea disabled={busy||!canEdit} value={p.permission} maxLength={2000} rows={4} onChange={e=>update('permission',e.target.value)} placeholder="Identify the artwork and who authorized its use on Seeds."/></Field>
      <label className="flex items-start gap-3 text-sm"><Checkbox disabled={busy||!canEdit} checked={p.compliance} onCheckedChange={v=>update('compliance',v===true)}/>Artwork is static, keeps essential content 5% from each edge, contains no tracking, imitated trading controls or investment-return promises.</label>
      <label className="flex items-start gap-3 text-sm"><Checkbox disabled={busy||!canEdit} checked={final} onCheckedChange={v=>setFinal(v===true)}/>I reviewed the selected artwork, destinations and requested dates. I authorize submission of this revision for Seeds review; acceptance and booking are not guaranteed.</label>
      {canEdit?<div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={()=>void send('Save draft')}><Save/>Save private draft</Button><Button disabled={busy||!final} onClick={()=>void send('Submit')}><Send/>{busy?'Working…':'Submit for review'}</Button></div>:null}
      {['Draft','Needs changes','Submitted','Approved'].includes(detail.campaign.status)?<Button variant="ghost" disabled={busy} onClick={()=>{if(window.confirm('Cancel this private request?'))void send('Cancelled');}}>Cancel request</Button>:null}
      {error?<p role="alert" className="break-words text-sm text-destructive">{error}</p>:null}{receipt?<p role="status" className="flex items-start gap-2 text-sm text-primary"><CheckCircle2 className="size-4 shrink-0"/>{receipt}</p>:null}
    </section>
    <details><summary className="cursor-pointer text-sm font-medium">Artwork specifications and creator brief</summary><div className="mt-4"><CreativeSpecs/></div></details>
    <section className="space-y-3 border-t border-border pt-6"><h2 className="text-lg font-semibold">Request history</h2>{detail.events.map(e=><div key={e.id} className="text-sm"><strong>{e.action}</strong> · revision {e.revision}<p className="break-all text-xs text-muted-foreground">{e.created_at} · {e.actor_id}</p></div>)}</section>
  </div>;
}