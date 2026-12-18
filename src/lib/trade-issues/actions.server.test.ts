import { expect, test } from "bun:test";

test("real staff entry points reject a second recovery and Call off while the first recovery is sending", () => {
  const script = `
    import {mock} from "bun:test";
    let heldToken=null, derived=0, cancelled=0, notices=0, sends=0;
    let unblock, reached;
    const atSend=new Promise(resolve=>reached=resolve);
    const wait=new Promise(resolve=>unblock=resolve);
    const trade={id:"test-trade",pair:"TSD_TXC",side:"buy",amount:10,price:0.1,status:"disputed",maker_id:"seller",taker_id:"buyer",maker_order_id:"maker-order",taker_order_id:"taker-order",settle_started_at:"2026-12-04T00:00:00Z"};
    const events=[];
    mock.module("@/integrations/supabase/client.server",()=>({supabaseAdmin:{
      rpc:async(name,args)=>{
        if(name==="claim_trade_issue_action"){
          if(heldToken || trade.status!=="disputed")return {data:false,error:null};
          heldToken=args._token;return {data:true,error:null};
        }
        if(name==="release_trade_issue_action"){if(heldToken===args._token)heldToken=null;return {data:null,error:null};}
        if(name==="transition_trade_issue_action"){
          if(heldToken!==args._token || trade.status!=="disputed")return {data:false,error:null};
          trade.status=args._status;return {data:true,error:null};
        }
        if(name==="cancel_trade_issue_approval"){cancelled++;return {data:false,error:null};}
        throw Error("Unexpected RPC "+name);
      },
      from(table){
        let rows=table==="trades"?[trade]:table==="escrows"?[
          {leg:"tsd",release_txid:"test-payment",confirmed_at:"2026-12-04T00:01:00Z"},
          {leg:"txc",release_txid:null,confirmed_at:null}
        ]:table==="profiles"?[{id:"seller",display_name:"Test seller"},{id:"buyer",display_name:"Test buyer"}]:table==="trade_events"?events:table==="send_approvals"||table==="trade_payment_replacements"?[]:null;
        if(!rows)throw Error("Unexpected table "+table);
        const q={select(){return q},eq(){return q},in(){return q},order(){return q},limit(){return q},
          maybeSingle:async()=>({data:rows[0]??null,error:null}),
          insert(row){events.push(row);return Promise.resolve({data:null,error:null})},
          then(resolve,reject){return Promise.resolve({data:rows,error:null}).then(resolve,reject)}};return q;
      }
    }}));
    mock.module("@/lib/settle/confirm.server",()=>({tradingFrozenReason:async()=>null,advanceOne:async()=>{sends++;reached();await wait;return "sent_second";}}));
    mock.module("@/lib/pocket-send/trade.server",()=>({previewPocketLeg:async()=>({ready:true,fromAddress:"test-from",toAddress:"test-to",amount:10}),tapTermsOf:()=>({})}));
    mock.module("@/lib/pocket-send/pocket.server",()=>({pocketSender:async()=>({ok:true,address:"test-from",link:{id:"test-link"}})}));
    mock.module("@/lib/order-approval/order-approval.server",()=>({fillApprovalFromOrder:async()=>{derived++;return {kind:"approved",row:{id:"shared-row",meta:{order_approval_id:"order-tap"}}};}}));
    mock.module("@/lib/telegram.server",()=>({notifyUser:async()=>{notices++;}}));
    const {askToFinish,callOff}=await import("./src/lib/trade-issues/finish.server.ts");
    const first=askToFinish("admin-a","test-trade");
    await atSend;
    const second=await askToFinish("admin-b","test-trade");
    const calloff=await callOff("admin-b","test-trade");
    if(second.ok || calloff.ok || derived!==1 || cancelled!==0 || sends!==1 || notices!==1)throw Error("Competing staff action interrupted recovery");
    unblock();
    if(!(await first).ok || heldToken!==null || trade.status!=="both_funded")throw Error("Owner did not finish and release");
  `;
  const result = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe", timeout: 10_000 });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
});