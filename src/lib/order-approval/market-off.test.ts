import { expect, test } from "bun:test";

test("real market request with Off saves zero, fixes finite book price, checks funds before approval, and defaults to 2%", () => {
  // Isolated process: server dependencies are mocked without contaminating other tests.
  const script = `
    import { mock } from "bun:test";
    let saved, approval, pay, short = false, approvals = 0, inserts = 0;
    const levels = [{ price: 0.05, amount: 1000, filled: 0 }, { price: 0.06, amount: 5000, filled: 0 }];
    mock.module("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {
      from(table) {
        if (table === "orders") {
          const q = { select(){return q}, eq(){return q}, in(){return q}, neq(){return q}, order(){return q}, limit: async () => ({data:levels,error:null}) }; return q;
        }
        if (table === "order_requests") return { insert(row) {saved=row; inserts++; return {select:()=>({single:async()=>({data:{id:"test-request"},error:null})})}} };
        throw Error("Unexpected table");
      }
    }}));
    mock.module("@/lib/trading.server", () => ({orderGateProblem:async()=>null}));
    mock.module("@/lib/pocket-send/trade.server", () => ({orderPayProblem:async(_,leg,amount)=>{pay=amount;return short?"Not enough fee money":null}}));
    mock.module("@/lib/pocket-send/pocket.server", () => ({pocketSender:async()=>({ok:true,address:"test-pocket",link:{id:"test-link"}})}));
    mock.module("@/lib/autosettle.server", () => ({pairReference:async()=>null}));
    mock.module("@/lib/pocket-send/approvals.server", () => ({requestSendApproval:async(row)=>{approval=row;approvals++;return {expires_at:"2099-01-01"}}}));
    const {requestOrder}=await import("./src/lib/order-approval/order-approval.server.ts");
    await requestOrder("test-user","TSD_TXC",{type:"market",side:"buy",amount:1600,slippagePct:0});
    if(saved.slippage_pct!==0 || saved.price!==0.06 || pay!==96 || approval.amount!==96 || approvals!==1) throw Error("Off terms or caps changed");
    await requestOrder("test-user","TSD_TXC",{type:"market",side:"buy",amount:1600});
    if(saved.price!==0.051 || pay!==81.6) throw Error("2% default changed");
    short=true;
    try {await requestOrder("test-user","TSD_TXC",{type:"market",side:"buy",amount:1600,slippagePct:0});throw Error("Shortfall passed");}
    catch(e){if(e.message!=="Not enough fee money")throw e;}
    if(approvals!==2 || inserts!==2) throw Error("Shortfall reserved an order or approval");
  `;
  const result = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe" });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
});