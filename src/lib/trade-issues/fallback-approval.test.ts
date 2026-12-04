import { expect, test } from "bun:test";

test("staff fallback cannot replace another recovery worker's live approval", () => {
  const script = `
    import {mock} from "bun:test";
    let writes=0;
    mock.module("@/integrations/supabase/client.server",()=>({supabaseAdmin:{from(table){
      if(table!=="send_approvals")throw Error("Unexpected table");
      const q={select(){return q},eq(){return q},in(){return q},maybeSingle:async()=>({data:{
        id:"shared-row",user_id:"payer",link_id:"link",amount:1,from_address:"from",to_address:"to",status:"approved",
        expires_at:"2099-01-01",meta:{order_approval_id:"order-tap"}
      }}),update(){writes++;throw Error("Must not replace approval")}};return q;
    }}}));
    const {requestSendApproval}=await import("./src/lib/pocket-send/approvals.server.ts");
    let refused=false;
    try {await requestSendApproval({userId:"payer",linkId:"link",purpose:"trade_leg",refId:"trade",leg:"tsd",amount:1,from:"from",to:"to",what:"test",meta:{finish_request:"1"},replaceExisting:false});}
    catch(e){refused=e.message.includes("already has an approval");}
    if(!refused || writes!==0)throw Error("Staff fallback touched a shared approval");
  `;
  const result = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe" });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
});