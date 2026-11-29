import { expect,test } from 'bun:test';
import { createClient } from '@supabase/supabase-js';

// Isolated local backend only; never run these checks against a remote deployment.
const url=process.env['SUPABASE_URL']??'';
const local=/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(url);
const run=local?test:test.skip;
function client(key:string){return createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>{const h=new Headers(init?.headers);if(key.startsWith('sb_')&&h.get('Authorization')===`Bearer ${key}`)h.delete('Authorization');h.set('apikey',key);return fetch(input,{...init,headers:h});}}});}
async function advertiser(){const sb=client(process.env['SUPABASE_PUBLISHABLE_KEY']??'');const {error}=await sb.auth.signInWithPassword({email:'advertiser-b@example.com',password:'DraftAdsOnly-2026!'});if(error)throw new Error('Apply the isolated draft example data before running access tests.');return sb;}
run('invitations have no direct browser read permission',async()=>{const sb=await advertiser();const {error}=await sb.from('ad_intake_invites').select('id');expect(error?.code).toBe('42501');});
run('advertiser cannot directly write any intake record or audit history',async()=>{const sb=await advertiser();for(const table of ['ad_intake_campaigns','ad_intake_invites','ad_intake_assets','ad_intake_events']){const {error}=await sb.from(table).update({id:crypto.randomUUID()}).eq('id',crypto.randomUUID());expect(error?.code).toBe('42501');}});
run('cross-advertiser campaign and artwork remain invisible',async()=>{const sb=await advertiser();const {data:campaigns,error}=await sb.from('ad_intake_campaigns').select('id');expect(error).toBeNull();expect(campaigns).toEqual([]);const {data:assets}=await sb.from('ad_intake_assets').select('id');expect(assets).toEqual([]);});
run('privileged mutation and acceptance functions cannot be called by members',async()=>{const sb=await advertiser();const {error}=await sb.rpc('ad_intake_accept',{_hash:'0'.repeat(64),_user:'ad000000-0000-4000-8000-000000000002'});expect(error?.code).toBe('42501');});
run('no public or advertiser storage listing is available',async()=>{const sb=await advertiser();const {data}=await sb.storage.from('seeds-creatives').list('intake');expect(data??[]).toEqual([]);});