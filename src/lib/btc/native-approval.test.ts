import { expect, test } from "bun:test";

test("an old TSD-paying Bitcoin buy approval cannot authorize a native Bitcoin fill", () => {
 const script = `
 import { mock } from "bun:test";
 let approvalModel = "legacy", orderModel = "native_btc";
 mock.module("@/integrations/supabase/client.server",()=>({supabaseAdmin:{from(table){const q={select(){return q},eq(){return q},order(){return q},limit(){return q},maybeSingle:async()=>({data:table==="orders"?{pair:"BTC_TSD",settlement_model:orderModel}:{id:"approval",user_id:"payer",status:"approved",expires_at:new Date(Date.now()+100000).toISOString(),meta:{pair:"BTC_TSD",settlement_model:approvalModel}}})};return q}}}));
 mock.module("@/lib/pocket-send/pocket.server",()=>({pocketSender:async()=>({ok:false,reason:"Native identity accepted"})}));
 const {fillApprovalFromOrder}=await import("./src/lib/order-approval/order-approval.server.ts");
 const trade={id:"trade",pair:"BTC_TSD",side:"buy",price:100,taker_id:"payer",maker_id:"seller",taker_order_id:"buy",maker_order_id:"sell"};
 const run=()=>fillApprovalFromOrder(trade,"tsd","payer",{amount:100,to:"receiver"});
 let r=await run(); if(r.kind!=="problem"||!r.reason.includes("old approval"))throw Error("Legacy TSD buy tap was accepted");
 approvalModel="native_btc";r=await run();if(r.kind!=="problem"||r.reason!=="Native identity accepted")throw Error("Native identity was refused");
 orderModel="legacy";r=await run();if(r.kind!=="problem"||!r.reason.includes("old approval"))throw Error("Legacy order was accepted");
 `;
 const result=Bun.spawnSync(["bun","-e",script],{stdout:"pipe",stderr:"pipe",timeout:10000});
 expect(result.stderr.toString()).toBe("");expect(result.exitCode).toBe(0);
});
