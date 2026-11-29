import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { requireAdmin } from '@/lib/admin-guard';
import { CREATIVE_BUCKET, CREATIVE_MAX_BYTES, CREATIVE_SPECS } from '../creative-rules';
import { AD_SPOTS } from '../ad-rules';
import { inviteSchema, payloadSchema, submissionProblem, blankPayload, type CampaignPayload } from './rules';
import type { Database } from '@/integrations/supabase/types';

type Tables = Database['public']['Tables'];
export type Campaign = Tables['ad_intake_campaigns']['Row'];
export type Asset = Tables['ad_intake_assets']['Row'] & { preview:string };
export type Event = Tables['ad_intake_events']['Row'];
export type CampaignDetail = {campaign:Campaign; payload:CampaignPayload; assets:Asset[]; events:Event[]; invitation:{expires_at:string; revoked_at:string|null; accepted_at:string|null}};
const idInput = z.object({id:z.string().uuid()});
async function digest(s: Uint8Array) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(s))), b=>b.toString(16).padStart(2,'0')).join(''); }

export const advertiserCampaigns = createServerFn({method:'GET'}).middleware([requireSupabaseAuth]).handler(async ({context}):Promise<Campaign[]> => {
  const {data,error} = await context.supabase.from('ad_intake_campaigns').select('*').order('updated_at',{ascending:false}).limit(100);
  if(error) throw new Error('Could not load campaign requests.'); return data ?? [];
});
export const acceptAdvertiserInvite = createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator((x:unknown)=>z.object({token:z.string().regex(/^[a-f0-9]{64}$/)}).strict().parse(x)).handler(async ({data,context}) => {
  const {supabaseAdmin:sb} = await import('@/integrations/supabase/client.server');
  const {data:rate,error:rateError} = await sb.rpc('api_bump_rate',{_key:`intake-accept:${context.userId}`,_weight:1,_window:new Date(Math.floor(Date.now()/60000)*60000).toISOString()});
  if(rateError || Number(rate)>10) throw new Error('Too many invitation attempts. Try again in a minute.');
  const {data:id,error} = await sb.rpc('ad_intake_accept',{_hash:await digest(new TextEncoder().encode(data.token)),_user:context.userId});
  if(error || !id) throw new Error('Invitation unavailable: it may be expired, revoked, already accepted, or intended for another Seeds account.');
  return {id};
});
export const advertiserDetail = createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator((x:unknown)=>idInput.parse(x)).handler(async ({data,context}):Promise<CampaignDetail> => {
  const {data:c,error} = await context.supabase.from('ad_intake_campaigns').select('*').eq('id',data.id).maybeSingle();
  if(error || !c) throw new Error('This campaign invitation is unavailable.');
  const {supabaseAdmin:sb} = await import('@/integrations/supabase/client.server');
  return detail(sb,c);
});
async function detail(sb:typeof import('@/integrations/supabase/client.server').supabaseAdmin,c:Campaign):Promise<CampaignDetail> {
  const [assets,events,inv] = await Promise.all([sb.from('ad_intake_assets').select('*').eq('campaign_id',c.id).order('created_at'),sb.from('ad_intake_events').select('*').eq('campaign_id',c.id).order('created_at'),sb.from('ad_intake_invites').select('expires_at,revoked_at,accepted_at').eq('campaign_id',c.id).single()]);
  if(assets.error || events.error || inv.error || !inv.data) throw new Error('Could not load private request details.');
  const {data:bucket,error:bucketError}=await sb.storage.getBucket(CREATIVE_BUCKET);
  if(bucketError || !bucket || bucket.public) throw new Error('Private artwork storage is unavailable.');
  const signed = await Promise.all((assets.data ?? []).map(async a=>{
    const {data,error}=await sb.storage.from(CREATIVE_BUCKET).createSignedUrl(a.path,300);
    if(error || !data) throw new Error('Could not prepare a private artwork preview.');
    return {...a,preview:data.signedUrl};
  }));
  const raw = c.payload as Record<string,unknown>;
  const clean = Object.fromEntries(Object.entries(raw).filter(([k])=>k!=='permission_evidence'));
  const parsed = payloadSchema.safeParse(clean);
  return {campaign:c,payload:parsed.success ? parsed.data:blankPayload(c.advertiser_name),assets:signed,events:events.data??[],invitation:inv.data};
}
export const uploadSubmissionArt = createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator((x:FormData)=>{if(!(x instanceof FormData))throw new Error('Invalid upload.'); return x;}).handler(async ({data,context})=>{
  const id=z.string().uuid().parse(data.get('campaign_id')), spot=z.enum(AD_SPOTS).parse(data.get('spot'));
  const {data:c}=await context.supabase.from('ad_intake_campaigns').select('id,status').eq('id',id).maybeSingle();
  if(!c || !['Draft','Needs changes','Approved'].includes(c.status)) throw new Error('Upload unavailable for this campaign.');
  const file=data.get('file');
  if(!(file instanceof File) || !file.size || file.size>CREATIVE_MAX_BYTES || !['image/png','image/jpeg','image/webp'].includes(file.type)) throw new Error('Choose a static PNG, JPG or WebP, at most 2 MiB.');
  const {supabaseAdmin:sb}=await import('@/integrations/supabase/client.server');
  const {data:rate,error:rateError}=await sb.rpc('api_bump_rate',{_key:`intake-upload:${context.userId}`,_weight:1,_window:new Date(Math.floor(Date.now()/60000)*60000).toISOString()});
  if(rateError || Number(rate)>5) throw new Error('Upload limit reached. Try again in a minute.');
  const {data:count,error:countError}=await sb.from('ad_intake_assets').select('id').eq('campaign_id',id).limit(31);
  if(countError || (count?.length??0)>=30) throw new Error('This campaign has reached its 30-file revision limit. Ask Seeds for a new invitation.');
  const {data:bucket,error:bucketError}=await sb.storage.getBucket(CREATIVE_BUCKET);
  if(bucketError || !bucket || bucket.public) throw new Error('Private artwork storage is unavailable.');
  const {normalizeOnServer}=await import('./image.server');
  const source=new Uint8Array(await file.arrayBuffer()), output=normalizeOnServer(source,spot), assetId=crypto.randomUUID(), path=`intake/${id}/${assetId}.png`;
  const {error:uploadError}=await sb.storage.from(CREATIVE_BUCKET).upload(path,output,{contentType:'image/png',upsert:false});
  if(uploadError) throw new Error('Artwork could not be uploaded. Try again.');
  const spec=CREATIVE_SPECS[spot];
  const {error}=await sb.rpc('ad_intake_asset_add',{_id:assetId,_campaign:id,_user:context.userId,_path:path,_spot:spot,_name:file.name.replace(/[\u0000-\u001f\u007f]/g,'').slice(0,160),_width:spec.width,_height:spec.height,_input:file.size,_output:output.length,_sha:await digest(output)});
  if(error){await sb.storage.from(CREATIVE_BUCKET).remove([path]); throw new Error('Request changed or invitation expired. Reload before uploading.');}
  return {id:assetId};
});
export const saveSubmission = createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator((x:unknown)=>z.object({id:z.string().uuid(),revision:z.number().int().nonnegative(),action:z.enum(['Save draft','Submit','Cancelled']),payload:payloadSchema,final_review:z.boolean()}).strict().parse(x)).handler(async ({data,context})=>{
  const {data:c}=await context.supabase.from('ad_intake_campaigns').select('*').eq('id',data.id).maybeSingle();
  if(!c) throw new Error('This campaign invitation is unavailable.');
  if(data.action==='Submit'){ const problem=submissionProblem(data.payload); if(problem)throw new Error(problem); if(!data.final_review)throw new Error('Confirm the final review before submitting.'); }
  const {supabaseAdmin:sb}=await import('@/integrations/supabase/client.server');
  const {data:assets,error:assetError}=await sb.from('ad_intake_assets').select('*').eq('campaign_id',data.id);
  if(assetError)throw new Error('Could not verify artwork.');
  for(const p of data.payload.placements){if(!p.asset_id)continue; const a=assets?.find(a=>a.id===p.asset_id),s=CREATIVE_SPECS[p.spot]; if(!a||a.width!==s.width||a.height!==s.height)throw new Error('Artwork must belong to this campaign and match its placement.');}
  const permission=data.action==='Submit'?{statement:data.payload.permission,submitter_id:context.userId,submitted_at:new Date().toISOString(),artwork:data.payload.placements.map(p=>({asset_id:p.asset_id,sha256:assets?.find(a=>a.id===p.asset_id)?.sha256})),final_review:true}:null;
  const {data:revision,error}=await sb.rpc('ad_intake_mutate',{_id:data.id,_actor:context.userId,_revision:data.revision,_action:data.action,_payload:{...data.payload,permission_evidence:permission},_note:'',_admin:false});
  if(error)throw new Error('Request changed or invitation expired. Reload before continuing.'); return {revision,status:data.action==='Submit'?'Submitted':data.action==='Cancelled'?'Cancelled':'Draft'};
});
export const intakeAdminList = createServerFn({method:'GET'}).middleware([requireSupabaseAuth]).handler(async ({context})=>{
  await requireAdmin(context as never); const {supabaseAdmin:sb}=await import('@/integrations/supabase/client.server');
  const [campaigns,recipients]=await Promise.all([sb.from('ad_intake_campaigns').select('*').order('updated_at',{ascending:false}).limit(200),sb.from('profiles').select('id,display_name').order('created_at',{ascending:false}).limit(200)]);
  if(campaigns.error||recipients.error)throw new Error('Could not load advertiser review.'); return {campaigns:campaigns.data??[],recipients:recipients.data??[]};
});
export const intakeAdminDetail = createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator((x:unknown)=>idInput.parse(x)).handler(async ({data,context})=>{
  await requireAdmin(context as never); const {supabaseAdmin:sb}=await import('@/integrations/supabase/client.server');const {data:c}=await sb.from('ad_intake_campaigns').select('*').eq('id',data.id).maybeSingle();if(!c)throw new Error('Campaign not found.'); return detail(sb,c);
});
export const createAdvertiserInvite = createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator((x:unknown)=>inviteSchema.parse(x)).handler(async ({data,context})=>{
  await requireAdmin(context as never);
  const expires=Date.parse(data.expires_at);if(expires<=Date.now()||expires>Date.now()+30*86400000)throw new Error('Invitation expiry must be within the next 30 days.');
  const {supabaseAdmin:sb}=await import('@/integrations/supabase/client.server');
  const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join(''),id=crypto.randomUUID();
  const {error}=await sb.rpc('ad_intake_create',{_id:id,_invite:crypto.randomUUID(),_recipient:data.recipient_id,_creator:context.userId,_name:data.advertiser_name,_kind:data.advertiser_kind,_evidence:data.eligibility_evidence,_coin:data.listed_coin_slug ?? '',_label:data.campaign_label,_hash:await digest(new TextEncoder().encode(token)),_expiry:data.expires_at});
  if(error)throw new Error('Could not create the invitation. Verify the Seeds recipient account.');return {id,token};
});
const reviewSchema=z.object({id:z.string().uuid(),revision:z.number().int().nonnegative(),action:z.enum(['Needs changes','Approved','Rejected','Revoke invitation']),note:z.string().trim().max(2000),checks:z.object({eligibility:z.boolean(),destination:z.boolean(),artwork:z.boolean(),dates:z.boolean(),permission:z.boolean(),compliance:z.boolean()})}).strict();
export const reviewSubmission = createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator((x:unknown)=>reviewSchema.parse(x)).handler(async ({data,context})=>{
  await requireAdmin(context as never);const {supabaseAdmin:sb}=await import('@/integrations/supabase/client.server');
  if(['Needs changes','Rejected'].includes(data.action)&&data.note.length<3)throw new Error('Add a review note.');
  if(data.action==='Approved'){
    if(!Object.values(data.checks).every(Boolean))throw new Error('Complete all six review checks.');
    const {data:c}=await sb.from('ad_intake_campaigns').select('*').eq('id',data.id).single(); if(!c)throw new Error('Request missing.');
    const raw=c.payload as Record<string,unknown>;const p=payloadSchema.parse(Object.fromEntries(Object.entries(raw).filter(([k])=>k!=='permission_evidence')));const problem=submissionProblem(p);if(problem)throw new Error(problem);
    if(!raw['permission_evidence'])throw new Error('Written permission evidence is missing.');
    const {data:access}=await sb.rpc('ad_intake_access',{_campaign:data.id,_user:c.recipient_id});if(!access)throw new Error('Invitation expired or revoked; this request cannot be approved.');
  }
  const {data:revision,error}=await sb.rpc('ad_intake_mutate',{_id:data.id,_actor:context.userId,_revision:data.revision,_action:data.action,_payload:{},_note:JSON.stringify({note:data.note,checks:data.checks}),_admin:true});
  if(error)throw new Error('Request changed. Reload before reviewing this revision.');return {revision};
});