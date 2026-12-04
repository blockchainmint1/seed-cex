import { expect, test } from "bun:test";

// Each server test runs in isolation, with no real database, messages, keys or sends.
const setup = `
  import { mock } from "bun:test";
  const links = [
    {id:"old-link",user_id:"member",status:"revoked",account:1106,paths:{},xpubs:{}},
    {id:"active-link",user_id:"member",status:"active",account:1106,paths:{},xpubs:{},key_ciphertext:"test-key"},
    {id:"other-link",user_id:"other",status:"active",account:1106,paths:{},xpubs:{}}
  ];
  const approvals = [
    {id:"old-order",user_id:"member",link_id:"old-link",status:"approved",purpose:"order",ref_id:"order-a",meta:{approved:true}},
    {id:"new-order",user_id:"member",link_id:"active-link",status:"approved",purpose:"order",ref_id:"order-b",meta:{approved:true}},
    {id:"pending",user_id:"member",link_id:"old-link",status:"pending",purpose:"swap_out",meta:{}},
    {id:"spent",user_id:"member",link_id:"old-link",status:"used",purpose:"trade_leg",meta:{}},
    {id:"other-order",user_id:"other",link_id:"other-link",status:"approved",purpose:"order",ref_id:"order-c",meta:{}}
  ];
  const orders = new Map([
    ["order-a",{id:"order-a",status:"open"}], ["order-b",{id:"order-b",status:"partial"}], ["order-c",{id:"order-c",status:"open"}]
  ]);
  const requests = [...orders.keys()].map(id=>({id,status:"placed",working_until:null}));
  const notices = [], emails = [], pauses = [];
  mock.module("@/integrations/supabase/client.server",()=>({supabaseAdmin:{
    from(table){
      const rows = table === "hme_links" ? links : table === "send_approvals" ? approvals : table === "hme_trade_proposals" ? []
        : table === "orders" ? [...orders.values()] : table === "order_requests" ? requests : null;
      if(!rows) throw Error("Unexpected table: "+table);
      let update = {}, predicates = [];
      const result = () => { const data=rows.filter(r=>predicates.every(p=>p(r))); for(const r of data)Object.assign(r,update); return {data,error:null}; };
      const q={update(v){update=v;return q},eq(k,v){predicates.push(r=>r[k]===v);return q},
        in(k,v){predicates.push(r=>v.includes(r[k]));return q},select(){return q},
        maybeSingle:async()=>{const r=result();return {data:r.data[0]??null,error:null}},
        then(resolve,reject){return Promise.resolve(result()).then(resolve,reject)}};
      return q;
    }
  }}));
  mock.module("@/lib/telegram.server",()=>({notifyUser:async(...args)=>notices.push(args)}));
  mock.module("@/lib/move-link.server",()=>({pauseAiBuying:async(id)=>pauses.push(id)}));
  mock.module("@/lib/email/send.server",()=>({emailAccountChange:async(...args)=>emails.push(args)}));
  mock.module("@/lib/pockets/extra-addresses.server",()=>({extraPocketAddresses:()=>[]}));
  mock.module("@/lib/pockets/hme-support",()=>({recoveryLines:()=>[]}));
  const {revokeActiveHmeLinks}=await import("./src/lib/hme-link-revoke.server.ts");
`;

function run(script: string) {
  const result = Bun.spawnSync(["bun", "-e", setup + script], { stdout: "pipe", stderr: "pipe" });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
}

test("disconnect ends older and current order approvals, removes both orders, and leaves other members and spent approvals alone", () => {
  run(`
    const result=await revokeActiveHmeLinks("member","seeds");
    if(result.revoked!==1)throw Error("Did not revoke active link");
    for(const id of ["old-order","new-order","pending"]){
      if(approvals.find(r=>r.id===id)?.status!=="cancelled")throw Error("Live approval survived: "+id);
    }
    if(orders.get("order-a")?.status!=="cancelled" || orders.get("order-b")?.status!=="cancelled")throw Error("Order stayed on book");
    if(orders.get("order-a")?.cancel_reason!=="approval_ended" || orders.get("order-b")?.cancel_reason!=="approval_ended")throw Error("Wrong cancellation reason");
    if(orders.get("order-c")?.status!=="open" || approvals.find(r=>r.id==="other-order")?.status!=="approved")throw Error("Other member touched");
    if(approvals.find(r=>r.id==="spent")?.status!=="used")throw Error("Spent evidence touched");
    if(links.find(r=>r.id==="active-link")?.key_ciphertext!==null)throw Error("Key not deleted");
    if(notices.length!==1 || notices[0][0]!=="member" || emails.length!==1 || pauses[0]!=="member")throw Error("Disconnect follow-up wrong");
  `);
});

test("a stale Telegram revoke cannot end standing approvals or disconnect a replacement link", () => {
  run(`
    const result=await revokeActiveHmeLinks("member","telegram","old-link");
    if(result.revoked!==0)throw Error("Stale link revoked");
    if(links.find(r=>r.id==="active-link")?.status!=="active")throw Error("Replacement link touched");
    if(approvals.find(r=>r.id==="old-order")?.status!=="approved" || orders.get("order-a")?.status!=="open")throw Error("Standing approval ended");
    if(notices.length || emails.length || pauses.length)throw Error("Stale revoke had side effects");
  `);
});

test("a current owner-verified Telegram revoke also ends approvals issued before relinking", () => {
  run(`
    const result=await revokeActiveHmeLinks("member","telegram","active-link");
    if(result.revoked!==1 || approvals.find(r=>r.id==="old-order")?.status!=="cancelled")throw Error("Older approval survived Telegram revoke");
    if(orders.get("order-a")?.status!=="cancelled" || orders.get("order-b")?.status!=="cancelled")throw Error("Orders survived Telegram revoke");
  `);
});

test("a revoke targeting another member's link cannot change either member's orders or approvals", () => {
  run(`
    const result=await revokeActiveHmeLinks("member","telegram","other-link");
    if(result.revoked!==0 || links.find(r=>r.id==="other-link")?.status!=="active")throw Error("Another member's link touched");
    if(approvals.find(r=>r.id==="old-order")?.status!=="approved" || approvals.find(r=>r.id==="other-order")?.status!=="approved")throw Error("Approvals changed");
    if(orders.get("order-a")?.status!=="open" || orders.get("order-c")?.status!=="open" || notices.length || emails.length)throw Error("Wrong-owner revoke had side effects");
  `);
});