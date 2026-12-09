import { expect, test } from "bun:test";

for (const scenario of ["success", "missing_second", "contended", "unsafe", "frozen", "profile_error", "unfinished_previous"] as const) {
  test(`unsigned staff restart real entry point: ${scenario}`, () => {
    const script = `
      import {mock} from "bun:test";
      const scenario=${JSON.stringify(scenario)};
      let token=null, derived=0, sends=0, cancelled=0, fences=0;
      const trade={id:"trade",pair:"TSD_TXC",side:"buy",amount:500,price:0.08177,status:"disputed",maker_id:"seller",taker_id:"buyer",maker_order_id:"maker",taker_order_id:"taker",settle_started_at:"2026-12-07T00:00:00Z"};
      const escrows=[{leg:"tsd",release_txid:null,confirmed_at:null},{leg:"txc",release_txid:null,confirmed_at:null}];
      const events=[];
      mock.module("@/integrations/supabase/client.server",()=>({supabaseAdmin:{
        rpc:async(name,args)=>{
          if(name==="claim_trade_issue_action"){if(token)return {data:false,error:null};token=args._token;return {data:true,error:null};}
          if(name==="release_trade_issue_action"){if(token===args._token)token=null;return {data:null,error:null};}
          if(name==="cancel_trade_issue_approval"){cancelled++;return {data:true,error:null};}
          throw Error("unexpected RPC "+name);
        },
        from(table){
          let rows=table==="trades"?[trade]:table==="escrows"?escrows:table==="trade_events"?events:table==="send_approvals"?(scenario==="unfinished_previous"?[{id:"prior-derived",meta:{order_approval_id:"original-tsd"}}]:[]):table==="profiles"?[{id:"seller",display_name:"Seller"},{id:"buyer",display_name:"Buyer"}]:null;
          if(!rows)throw Error("unexpected table "+table);
          if(table==="profiles"&&scenario==="frozen")rows[0].trading_frozen_at="2026-12-07T00:00:00Z";
          let patch=null,filters=[];
          const result=()=>{
            if(table==="profiles"&&scenario==="profile_error")return {data:null,error:{message:"offline"}};
            if(patch){
              if(scenario==="contended")return {data:[],error:null};
              if(!filters.some(([k,v])=>k==="issue_action_token"&&v===token)||!filters.some(([k,v])=>k==="status"&&v==="disputed"))throw Error("transition not fenced");
              Object.assign(trade,patch);return {data:[{id:trade.id}],error:null};
            }
            return {data:rows,error:null};
          };
          const q={select(){return q},eq(k,v){filters.push([k,v]);return q},gt(k,v){if(k!=="issue_action_until")throw Error("missing lease check");return q},in(){return q},order(){return q},limit(){return q},update(p){patch=p;return q},maybeSingle:async()=>({data:rows[0]??null,error:null}),insert(row){events.push(row);return Promise.resolve({data:null,error:null})},then(resolve,reject){return Promise.resolve(result()).then(resolve,reject)}};return q;
        }
      }}));
      mock.module("@/lib/settle/unsigned-restart.server",()=>({fenceUnsignedTrade:async()=>{fences++;return scenario!=="unsafe";}}));
      mock.module("@/lib/settle/confirm.server",()=>({tradingFrozenReason:async()=>null}));
      mock.module("@/lib/pocket-send/trade.server",()=>({previewPocketLeg:async(payer)=>({ready:true,fromAddress:payer,toAddress:"other",amount:payer==="buyer"?40.885:500})}));
      mock.module("@/lib/order-approval/order-approval.server",()=>({fillApprovalFromOrder:async(t,leg,payer,fill)=>{
        if(t.price!==0.08177||t.amount!==500)throw Error("terms changed");
        derived++;if(scenario==="missing_second"&&derived===2)return {kind:"none"};
        return {kind:"approved",row:{id:"new-"+leg,meta:{order_approval_id:"original-"+leg}}};
      }}));
      mock.module("@/lib/telegram.server",()=>({notifyUser:async()=>{}}));
      mock.module("@/lib/autosettle.server",()=>({autoSettleTrades:async(ids)=>{if(trade.status!=="matched"||trade.settle_started_at!==null||derived!==2)throw Error("unsafe send ordering");sends++;}}));
      const {askToFinish}=await import("./src/lib/trade-issues/finish.server.ts");
      let result;
      try{result=await askToFinish("admin","trade");}catch(e){if(scenario!=="profile_error")throw e;result={ok:false};}
      if(scenario==="success"||scenario==="unfinished_previous"){if(!result.ok||sends!==1||cancelled!==(scenario==="unfinished_previous"?1:0)||fences!==2||!events.some(e=>e.event==="unsigned_trade_restarted"))throw Error("restart missing");}
      else{if(result.ok||sends!==0||trade.status!=="disputed")throw Error("unsafe restart");if(scenario==="missing_second"&&cancelled!==1)throw Error("first new row not closed");if(scenario==="contended"&&cancelled!==2)throw Error("unused rows not closed");if(["unsafe","frozen","profile_error"].includes(scenario)&&derived!==0)throw Error("unsafe derivation");}
      if(token!==null)throw Error("action token leaked");
    `;
    const result = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe", timeout: 10_000 });
    expect(result.exitCode, new TextDecoder().decode(result.stderr)).toBe(0);
  });
}
