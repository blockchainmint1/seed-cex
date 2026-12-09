import { expect, test } from "bun:test";
for (const scenario of ["success", "signature_wins", "read_error"] as const) test(`real unsigned-claim database fencing: ${scenario}`, () => {
  const script = `
    import {mock} from "bun:test";
    const scenario=${JSON.stringify(scenario)};
    let releases=0;
    const legs=[{id:"one",claimed_at:"2026-12-07T00:00:00Z",release_txid:null,funding_txid:null,sent_raw:null,sent_at:null,confirmed_at:null,funded_amount:0},{id:"two",claimed_at:null,release_txid:null,funding_txid:null,sent_raw:null,sent_at:null,confirmed_at:null,funded_amount:0}];
    mock.module("@/integrations/supabase/client.server",()=>({supabaseAdmin:{from(table){
      let patch=null,filters=[];
      const q={select(){return q},eq(k,v){filters.push([k,v]);return q},is(k,v){filters.push([k,v]);return q},not(){return q},update(p){patch=p;return q},then(resolve,reject){
        if(patch){
          releases++;
          for(const k of ["id","trade_id","claimed_at","release_txid","funding_txid","sent_raw","sent_at","confirmed_at","funded_amount"])if(!filters.some(([key])=>key===k))throw Error("Missing release fence "+k);
          if(scenario==="signature_wins"){legs[0].release_txid="signed";return Promise.resolve({data:[],error:null}).then(resolve,reject);}
          legs[0].claimed_at=null;return Promise.resolve({data:[{id:"one"}],error:null}).then(resolve,reject);
        }
        const response=scenario==="read_error"?{data:null,error:{message:"offline"},count:null}:table==="escrows"?{data:legs.map(l=>({...l})),error:null}:{data:null,count:0,error:null};
        return Promise.resolve(response).then(resolve,reject);
      }};return q;
    }}}));
    const {fenceUnsignedTrade}=await import("./src/lib/settle/unsigned-restart.server.ts");
    let result=false,failed=false;
    try{result=await fenceUnsignedTrade("trade");}catch{failed=true;}
    if(scenario==="success"&&(!result||releases!==1||legs[0].claimed_at!==null))throw Error("No safe release");
    if(scenario==="signature_wins"&&(result||legs[0].release_txid!=="signed"))throw Error("Signed evidence discarded");
    if(scenario==="read_error"&&(!failed||releases!==0))throw Error("Read failure did not fail closed");
  `;
  const result = Bun.spawnSync(["bun", "-e", script], { stdout: "pipe", stderr: "pipe", timeout: 10_000 });
  expect(result.exitCode, new TextDecoder().decode(result.stderr)).toBe(0);
});
