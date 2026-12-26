import { expect, test } from "bun:test";
import { coinConfirmationHash, newCoinConfirmation } from "./coin-confirmation";
import { coinEmailStatus } from "./coin-waitlist";
import { renderTemplate } from "./email/registry";

test("coin confirmations use distinct random tokens and never store the bearer value", () => {
  const a = newCoinConfirmation(), b = newCoinConfirmation();
  expect(a.token).toMatch(/^[0-9a-f]{64}$/);
  expect(a.hash).not.toBe(a.token); expect(a.token).not.toBe(b.token);
  expect(coinConfirmationHash(a.token)).toBe(a.hash);
  expect(coinConfirmationHash(a.token.slice(1))).toBeNull();
  expect(coinConfirmationHash(`<script>${a.token}</script>`)).toBeNull();
  expect(coinConfirmationHash("news." + a.token)).toBeNull();
});
test("admin status never labels an unconfirmed address as confirmed", () => {
  expect(coinEmailStatus({ confirmed_at: null, unsubscribed_at: null })).toBe("Awaiting confirmation");
  expect(coinEmailStatus({ confirmed_at: "now", unsubscribed_at: null })).toBe("Confirmed");
  expect(coinEmailStatus({ confirmed_at: "now", unsubscribed_at: "now" })).toBe("Unsubscribed");
});
test("confirmation email is not marketing or sign-in and includes ignore instructions", async () => {
  const r = await renderTemplate("coin-confirmation", { confirmationUrl: "https://seeds.honest.money/api/public/email/coin-confirm?t=" + "a".repeat(64) });
  expect(r.subject).toBe("Confirm your SEEDS coin waitlist email");
  expect(r.html).toContain("48 hours"); expect(r.html).toContain("ignore this email");
  expect(r.html).toContain("cannot sign you in"); expect(r.html).not.toContain("href=\"https://seeds.honest.money/account/alerts");
});

test("real campaign selection and delivery reject unconfirmed and unsubscribed coin addresses", () => {
  const script = `
    import { mock } from 'bun:test';
    let confirmed = false, unsubscribed = false, sent = 0, queued = 0;
    const coin = () => ({ id:'coin', email:'coin@example.com', confirmed_at: confirmed ? 'now' : null, unsubscribed_at: unsubscribed ? 'now' : null });
    const camp = { id:'camp', subject:'Coin news', body:'Hello coin subscriber', kind:'news', audience:'coin_waitlist', track_links:false };
    mock.module('@/lib/email/ses.server', () => ({sesConfigured:()=>true, sesSend:async()=>{sent++;return {messageId:'ses'};}}));
    mock.module('@/integrations/supabase/client.server', () => ({supabaseAdmin:{
      rpc:async(name,args)=>{ if(name==='prepare_email_campaign'){queued+=args._people.length;return {data:'camp',error:null};} return {data:[{id:'message', to_email:'coin@example.com', to_name:null}],error:null}; },
      from(table) {
        let filters=[], inserted=false, updated=false;
        const result=()=> {
          if(table==='seeds_coin_waitlist') {
            let data=[coin()];
            for(const [method,key,value] of filters) if(method==='not') data=data.filter(r=>r[key]!==null); else if(method==='is') data=data.filter(r=>r[key]===value);
            return {data,error:null,count:data.length};
          }
          if(table==='email_campaigns')return {data:[camp],error:null};
          if(table==='email_messages')return {data:updated?[{id:'message'}]:[],error:null,count:queued}; // an update answers with the line it changed
          throw Error('unexpected table '+table);
        };
        const q={
          select(){return q},order(){return q},range(){return q},in(){return q},eq(){return q},
          not(key,op,value){filters.push(['not',key,value]);return q},is(key,value){filters.push(['is',key,value]);return q},
          insert(rows){inserted=true;if(table==='email_messages')queued+=rows.length;return q},update(){updated=true;return q},
          single:async()=>({...result(),data:result().data[0]}),maybeSingle:async()=>({...result(),data:result().data[0]??null}),
          then(resolve,reject){return Promise.resolve(result()).then(resolve,reject)}
        };return q;
      }
    }}));
    process.env.EMAIL_LINK_SECRET='local-test-secret';
    const {createCampaign,sendCampaignBatch}=await import('@/lib/email-admin.server');
    const draft={audience:'coin_waitlist',subject:'Coin news',body:'Hello coin subscriber',eyebrow:'SEEDS coin',buttonLabel:'',buttonUrl:'',trackLinks:false};
    let refused=false; try{await createCampaign(draft,'admin')}catch(e){refused=e.message.includes('Nobody')}
    if(!refused || queued)throw Error('unconfirmed address was queued');
    const first=await sendCampaignBatch('camp');if(first.skipped!==1 || sent)throw Error('unconfirmed address received mail');
    confirmed=true;
    queued=0;await createCampaign(draft,'admin');if(queued!==1)throw Error('confirmed address missing');
    await sendCampaignBatch('camp');if(sent!==1)throw Error('confirmed address not sent');
    unsubscribed=true;
    const last=await sendCampaignBatch('camp');if(last.skipped!==1 || sent!==1)throw Error('opt-out was ignored');
  `;
  const r = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe", timeout: 20_000 });
  expect(new TextDecoder().decode(r.stderr)).toBe(""); expect(r.exitCode).toBe(0);
});
