import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import postgres from "postgres";

// Explicit opt-in to a disposable LOCAL database. Never use the Cloud connection.
const url = process.env["TP1_LOCAL_TEST_URL"];
if (url && !url.startsWith("postgres://nobody@127.0.0.1:55432/")) throw new Error("TP1 races require the isolated local test database");
const suite = url ? describe : describe.skip;
const control = url ? postgres(url, { max: 1, connection: { application_name: "tp1-control" } }) : null;
const a = url ? postgres(url, { max: 1, connection: { application_name: "tp1-a" } }) : null;
const b = url ? postgres(url, { max: 1, connection: { application_name: "tp1-b" } }) : null;

function sourceFunction(source: string, name: string) {
  let result = "";
  const pattern = new RegExp(`CREATE(?: OR REPLACE)? FUNCTION public\\.${name}\\([\\s\\S]*?AS (\\$[a-zA-Z_]*\\$)[\\s\\S]*?\\1;`, "g");
  for (const match of source.matchAll(pattern)) result = match[0];
  if (!result) throw new Error(`Missing production function ${name}`);
  return result.replace("CREATE FUNCTION", "CREATE OR REPLACE FUNCTION");
}

function productionFunction(name: string) {
  let result = "";
  for (const file of readdirSync("drizzle/migrations").filter(f => f.endsWith(".sql")).sort()) {
    const source = readFileSync(`drizzle/migrations/${file}`, "utf8");
    try { result = sourceFunction(source, name); } catch { /* Keep looking through migration history. */ }
  }
  if (!result) throw new Error(`Missing production function ${name}`);
  return result;
}

async function blockedByRowLock() {
  for (let i = 0; i < 200; i++) {
    const rows = await control!.unsafe("SELECT 1 FROM pg_stat_activity WHERE application_name='tp1-b' AND wait_event_type='Lock'");
    if (rows.length) return;
  }
  throw new Error("Second PostgreSQL connection never reached the explicit lock barrier");
}

const user = "33333333-3333-3333-3333-333333333333";
const link = "44444444-4444-4444-4444-444444444444";
async function beginCapacity(client: NonNullable<typeof control>, token: string, balance = 100) {
  expect((await client.unsafe("SELECT public.begin_asset_capacity($1,'BTC.BTC','pocket',$2) AS ok",[user,token]))[0]?.ok).toBe(true);
  return [{phase:"input",asset:"BTC.BTC",source_address:"pocket",amount:"60",observed_balance:String(balance),session:token}];
}
async function acquireCapacity(client: NonNullable<typeof control>, owner: string, holds: unknown[], kind = "race_test") {
  return client.unsafe("SELECT public.acquire_asset_capacity($1,$2,$3,$4)",[user,kind,owner,client.json(holds)]);
}
async function fixture(sell = false) {
  const rid = crypto.randomUUID(), approval = crypto.randomUUID();
  await control!.unsafe(`INSERT INTO public.tsd_routes(id,user_id,link_id,approval_origin,stage,direction,coin,coin_asset,amount_in,amount_usd,shown_usdc,shown_out,bridge_fee_bps,txc_address,evm_address,coin_address,created_at,updated_at)
    VALUES($1,$2,$3,'standalone','reserved',$4,$5,$6,350,350,350,0.0076,0,'txc-pocket','evm-pocket',$7,now(),now())`, [rid,user,link,sell ? "sell" : "buy",sell ? "USDC" : "BTC",sell ? "ETH.USDC" : "BTC.BTC",sell ? "evm-pocket" : "coin-pocket"]);
  await control!.unsafe(`INSERT INTO public.send_approvals(id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,status,meta,needs_pin,needs_tap,tap_verified_at,expires_at,created_at)
    SELECT $1,$2,$3,'swap_out',id,'tsd_route:'||direction,CASE WHEN direction='buy' THEN 'TSD' ELSE coin END,350,CASE WHEN direction='buy' THEN txc_address ELSE coin_address END,CASE WHEN direction='buy' THEN coin_address ELSE txc_address END,'approved',public.tsd_approval_terms(r),false,true,now(),now()+interval '15 minutes',now() FROM public.tsd_routes r WHERE id=$4`, [approval,user,link,rid]);
  await control!.unsafe("UPDATE public.tsd_routes SET approval_id=$1 WHERE id=$2",[approval,rid]);
  return { rid, approval };
}

async function bridgeFixture() {
  const id = crypto.randomUUID(), approval = crypto.randomUUID(), claim = crypto.randomUUID();
  const from = `0x${id.replaceAll("-", "").slice(0, 40).padEnd(40, "0")}`;
  const key = `ethereum:${from}`;
  await control!.unsafe(`INSERT INTO public.evm_bridge_transfers(id,user_id,link_id,provider,tool,origin_network,destination_network,token_in,token_out,from_address,amount_in,amount_in_units,expected_out_units,min_out_units,shown_out,amount_usd,terms,terms_hash,status,approval_id,claim_token,working_until)
    VALUES($1,$2,$3,'circle','CCTP v2 Standard','ethereum','base','0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48','0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',$4,10,'10000000','10000000','10000000',10,10,'{}','terms','ready',$5,$6,now()+interval '2 minutes')`, [id,user,link,from,approval,claim]);
  await control!.unsafe(`INSERT INTO public.send_approvals(id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,status,meta,needs_pin,needs_tap,tap_verified_at,expires_at,created_at)
    VALUES($1,$2,$3,'evm_bridge',$4,'circle:ethereum','USDC',10,$5,$5,'used','{"termsHash":"terms"}',false,true,now(),now()+interval '15 minutes',now())`, [approval,user,link,id,from]);
  return { id, approval, claim, from, key };
}

async function legacyFailedFixture() {
  const rid = crypto.randomUUID();
  await control!.unsafe("ALTER TABLE public.tsd_routes DISABLE TRIGGER tsd_route_approval_guard");
  try {
    await control!.unsafe(`INSERT INTO public.tsd_routes(id,user_id,link_id,approval_origin,stage,direction,coin,coin_asset,amount_in,amount_usd,shown_usdc,shown_out,bridge_fee_bps,txc_address,evm_address,coin_address,error,created_at,updated_at)
      VALUES($1,$2,$3,'legacy','failed','buy','USDC','ETH.USDC',10,10,10,10,0,'txc-pocket','evm-pocket','evm-pocket','Original insufficient-fee stop',now(),now())`, [rid,user,link]);
  } finally {
    await control!.unsafe("ALTER TABLE public.tsd_routes ENABLE TRIGGER tsd_route_approval_guard");
  }
  return rid;
}

suite("TP1 real two-connection PostgreSQL races (isolated schema, exact production functions)", () => {
  beforeAll(async () => {
    await control!.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    await control!.unsafe(readFileSync("scripts/tsd-race-schema.sql", "utf8"));
    await control!.unsafe("ALTER TABLE public.swap_sends ADD COLUMN signing_token uuid, ADD COLUMN signing_until timestamptz, ADD COLUMN parent_working_until timestamptz");
    await control!.unsafe("DROP FUNCTION IF EXISTS public.assign_swap_signer(uuid)");
    await control!.unsafe("ALTER TABLE public.tsd_routes ADD COLUMN input_final_at timestamptz, ADD COLUMN usdc_final_at timestamptz, ADD COLUMN child_final_at timestamptz, ADD COLUMN fee_eth_hold numeric DEFAULT 0, ADD COLUMN fee_txc_hold numeric DEFAULT 0, ADD COLUMN fee_hold_initialized_at timestamptz");
    // Dependencies first: the consent functions below call the P2P mirror helpers (migration 0263),
    // which read the P2P trade a mirrored route belongs to. The table is created here, not in the
    // shared schema file: the mirror suite builds its own from the real migrations (SEEDS-014).
    await control!.unsafe("CREATE TABLE public.p2p_trades (id uuid PRIMARY KEY, status text, released_at timestamptz, cancelled_at timestamptz, release_txid text, seller_id uuid, asset text, crypto_amount numeric, buyer_address text, reserve_asset text, reserve_amount numeric, conversion_route_id uuid)");
    for (const name of ["p2p_mirror_approval_matches", "p2p_mirror_consent"]) await control!.unsafe(productionFunction(name));
    for (const name of ["tsd_approval_terms","tsd_approval_matches","tsd_revision_terms","tsd_revision_matches","tsd_initial_consent","tsd_payment_consent","tsd_route_authorized","tsd_route_payment_allowed","tsd_route_approval_guard","tsd_approval_meta_guard","send_approvals_guard","authorize_tsd_route","tsd_signed_evidence_guard","record_tsd_signed_payment","swap_send_parent_live","reserve_swap_send","reserve_approved_swap","swap_payment_evidence_guard","record_swap_payment_core","record_swap_payment","record_swap_payment_owned","assign_swap_signer","reserve_approved_swap_owned","reserve_swap_send_owned","swap_signing_owner_guard","admin_close_unsigned_swap","admin_close_unsigned_route"]) {
      await control!.unsafe(productionFunction(name));
    }
    await control!.unsafe(productionFunction("tsd_hold_evidence_guard"));
    await control!.unsafe(`DO $roles$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
    END $roles$;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;`);
    await control!.unsafe(readFileSync("scripts/tsd-legacy-failed-reconciliation.sql", "utf8"));
    await control!.unsafe(`CREATE TRIGGER tsd_route_approval_guard BEFORE INSERT OR UPDATE ON public.tsd_routes FOR EACH ROW EXECUTE FUNCTION public.tsd_route_approval_guard();
      CREATE TRIGGER tsd_signed_evidence_guard BEFORE INSERT OR UPDATE ON public.tsd_routes FOR EACH ROW EXECUTE FUNCTION public.tsd_signed_evidence_guard();
      CREATE TRIGGER send_approvals_guard BEFORE UPDATE OR DELETE ON public.send_approvals FOR EACH ROW EXECUTE FUNCTION public.send_approvals_guard();
      CREATE TRIGGER swap_payment_evidence_guard BEFORE UPDATE OR DELETE ON public.swap_payment_evidence FOR EACH ROW EXECUTE FUNCTION public.swap_payment_evidence_guard();
      CREATE TRIGGER swap_signing_owner_guard BEFORE UPDATE ON public.swap_sends FOR EACH ROW EXECUTE FUNCTION public.swap_signing_owner_guard();
      CREATE TRIGGER tsd_hold_evidence_guard BEFORE UPDATE ON public.tsd_routes FOR EACH ROW EXECUTE FUNCTION public.tsd_hold_evidence_guard();
      CREATE UNIQUE INDEX swap_nonce_once ON public.swap_payment_evidence(network,lower(source_address),nonce) WHERE nonce IS NOT NULL;
      CREATE UNIQUE INDEX approval_once ON public.swap_sends(approval_id) WHERE approval_id IS NOT NULL;
      INSERT INTO public.hme_links(id,user_id,status) VALUES('${link}','${user}','active');`);
    await control!.unsafe(`CREATE TABLE public.pocket_withdrawals(id uuid PRIMARY KEY,user_id uuid,status text,txid text,confirmations integer);
      CREATE TABLE public.relay_swaps(id uuid PRIMARY KEY,user_id uuid,status text,deposit_txid text);
      CREATE TABLE public.gas_topups(route_id uuid,status text,txid text);`);
    await control!.unsafe(readFileSync("drizzle/migrations/0209_asset_capacity_reservations.sql","utf8"));
    await control!.unsafe(readFileSync("drizzle/migrations/0210_asset_capacity_reservation_rpcs.sql","utf8"));
    await control!.unsafe(readFileSync("drizzle/migrations/0215_capacity_identity_fee_reconciliation.sql","utf8"));
    await control!.unsafe(readFileSync("scripts/unsigned-trade-cancellation-capacity.sql","utf8"));
    await control!.unsafe("CREATE TABLE public.evm_sign_locks(lock_key text PRIMARY KEY,token uuid NOT NULL,expires_at timestamptz NOT NULL)");
    await control!.unsafe("ALTER TABLE public.send_approvals ADD CONSTRAINT send_approvals_purpose_check CHECK (true)");
    for (const file of ["0226_evm_bridge_execution.sql","0227_evm_bridge_nonce_and_capacity_hardening.sql","0228_evm_bridge_attestation_and_init_hardening.sql","0229_evm_bridge_recovery_fencing.sql","0230_evm_bridge_review_recovery_state.sql"]) {
      await control!.unsafe(readFileSync(`drizzle/migrations/${file}`,"utf8"));
    }
    await control!.unsafe(readFileSync("scripts/bx3-combined-daily-cap.sql","utf8"));
    // Audit RS1: the deployed owner-kind rule, so 'p2p_trade' is tested as P2P releases really use it.
    await control!.unsafe(readFileSync("drizzle/migrations/0234_capacity_owner_kind_allows_digits.sql","utf8"));
    await control!.unsafe(readFileSync("drizzle/migrations/0243_close_expired_swap_signers.sql","utf8"));
  });
  afterAll(async () => { await Promise.all([control?.end(),a?.end(),b?.end()]); });
  afterEach(async () => {
    await Promise.all([a!.unsafe("ROLLBACK"),b!.unsafe("ROLLBACK")]);
    await control!.unsafe("DELETE FROM public.asset_capacity_holds; DELETE FROM public.asset_capacity_sessions; DELETE FROM public.trades; DELETE FROM public.escrows");
  });

  test("duplicate owner callbacks serialize and consume exactly one approval", async () => {
    const f = await fixture();
    await a!.unsafe("BEGIN");
    await a!.unsafe("SELECT id FROM public.tsd_routes WHERE id=$1 FOR UPDATE",[f.rid]);
    const second = b!.unsafe("SELECT public.authorize_tsd_route($1,$2) AS ok",[f.rid,user]).execute();
    await blockedByRowLock();
    const first = await a!.unsafe("SELECT public.authorize_tsd_route($1,$2) AS ok",[f.rid,user]);
    await a!.unsafe("COMMIT");
    expect(first[0]?.ok).toBe(true);
    expect((await second)[0]?.ok).toBe(true);
    const approvals = await control!.unsafe("SELECT status,used_at FROM public.send_approvals WHERE id=$1",[f.approval]);
    expect(approvals[0]?.status).toBe("used");
    expect(approvals[0]?.used_at).not.toBeNull();
  });

  test("cancellation wins before consumption and cannot authorize a payment", async () => {
    const f = await fixture();
    await a!.unsafe("BEGIN");
    await a!.unsafe("SELECT id FROM public.send_approvals WHERE id=$1 FOR UPDATE",[f.approval]);
    const second = b!.unsafe("SELECT public.authorize_tsd_route($1,$2) AS ok",[f.rid,user]).execute();
    await blockedByRowLock();
    await a!.unsafe("UPDATE public.send_approvals SET status='cancelled' WHERE id=$1",[f.approval]);
    await a!.unsafe("COMMIT");
    expect((await second)[0]?.ok).toBe(false);
    expect((await control!.unsafe("SELECT authorized_at FROM public.tsd_routes WHERE id=$1",[f.rid]))[0]?.authorized_at).toBeNull();
  });

  test("consumption wins and a late cancellation cannot erase approval", async () => {
    const f = await fixture();
    await a!.unsafe("BEGIN");
    await a!.unsafe("SELECT public.authorize_tsd_route($1,$2)",[f.rid,user]);
    const second = b!.unsafe("UPDATE public.send_approvals SET status='cancelled' WHERE id=$1",[f.approval]).then(()=>false,()=>true);
    await blockedByRowLock();
    await a!.unsafe("COMMIT");
    expect(await second).toBe(true);
    await control!.unsafe("UPDATE public.send_approvals SET error='later network error' WHERE id=$1",[f.approval]);
    expect((await control!.unsafe("SELECT public.tsd_route_authorized($1,$2) AS ok",[f.rid,user]))[0]?.ok).toBe(true);
    await control!.unsafe("UPDATE public.tsd_routes SET stage='failed' WHERE id=$1",[f.rid]);
    expect((await control!.unsafe("SELECT stage FROM public.tsd_routes WHERE id=$1",[f.rid]))[0]?.stage).toBe("failed");
  });

  test("crash after evidence commit adopts identical bytes and rejects replacement", async () => {
    const f = await fixture();
    await control!.unsafe("SELECT public.authorize_tsd_route($1,$2)",[f.rid,user]);
    const lease = new Date(Date.now()+90_000).toISOString();
    await control!.unsafe("UPDATE public.tsd_routes SET stage='sending_tsd',working_until=$1 WHERE id=$2",[lease,f.rid]);
    await a!.unsafe("BEGIN");
    await a!.unsafe("SELECT id FROM public.tsd_routes WHERE id=$1 FOR UPDATE",[f.rid]);
    const second = b!.unsafe("SELECT public.record_tsd_signed_payment($1,$2,$3,'tsd','hash','same-bytes',NULL) AS ok",[f.rid,user,lease]).execute();
    await blockedByRowLock();
    expect((await a!.unsafe("SELECT public.record_tsd_signed_payment($1,$2,$3,'tsd','hash','same-bytes',NULL) AS ok",[f.rid,user,lease]))[0]?.ok).toBe(true);
    await a!.unsafe("COMMIT");
    expect((await second)[0]?.ok).toBe(true);
    expect((await control!.unsafe("SELECT public.record_tsd_signed_payment($1,$2,$3,'tsd','another-hash','other-bytes',NULL) AS ok",[f.rid,user,lease]))[0]?.ok).toBe(false);
    expect((await control!.unsafe("SELECT tsd_raw FROM public.tsd_routes WHERE id=$1",[f.rid]))[0]?.tsd_raw).toBe("same-bytes");
  });

  test("a replaced or expired worker cannot persist or clear its successor claim", async () => {
    const f = await fixture();
    await control!.unsafe("SELECT public.authorize_tsd_route($1,$2)",[f.rid,user]);
    const old = new Date(Date.now()-1000).toISOString(), next = new Date(Date.now()+90_000).toISOString();
    await control!.unsafe("UPDATE public.tsd_routes SET stage='sending_tsd',working_until=$1 WHERE id=$2",[next,f.rid]);
    await expect(a!.unsafe("SELECT public.record_tsd_signed_payment($1,$2,$3,'tsd','hash','stale-bytes',NULL)",[f.rid,user,old])).rejects.toThrow("lease ended");
    const cleared = await a!.unsafe("UPDATE public.tsd_routes SET working_until=NULL WHERE id=$1 AND working_until=$2 RETURNING id",[f.rid,old]);
    expect(cleared.length).toBe(0);
    expect((await control!.unsafe("SELECT tsd_txid FROM public.tsd_routes WHERE id=$1",[f.rid]))[0]?.tsd_txid).toBeNull();
  });

  test("two owner starts atomically adopt one swap and a failed reserve never consumes approval", async () => {
    const approval = crypto.randomUUID();
    const meta = { from: "BTC", to: "ETH", protocol: "thorchain", shownOut: 1 };
    await control!.unsafe(`INSERT INTO public.send_approvals(id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,status,meta,needs_pin,needs_tap,tap_verified_at,expires_at,created_at)
      VALUES($1,$2,$3,'swap_out',$1,'BTC','BTC',1,'btc-pocket','evm-pocket','approved',$4,false,true,now(),now()+interval '15 minutes',now())`,[approval,user,link,meta]);
    const args = { _user_id:user,_link_id:link,_protocol:"thorchain",_pocket:"BTC",_from_asset:"BTC.BTC",_to_asset:"ETH.ETH",_amount_in:1,_amount_usd:100,_expected_out:1,_min_out:0.98,_from_address:"btc-pocket",_destination:"evm-pocket",_vault:"vault",_router:"",_memo:"memo",_per_swap_max_usd:1000,_daily_max_usd:10000 };
    await expect(control!.unsafe("SELECT public.reserve_approved_swap_owned($1,$2,$3)",[approval,{...args,_per_swap_max_usd:1},meta])).rejects.toThrow("per-swap limit");
    expect((await control!.unsafe("SELECT status FROM public.send_approvals WHERE id=$1",[approval]))[0]?.status).toBe("approved");
    await a!.unsafe("BEGIN");
    const first = await a!.unsafe("SELECT public.reserve_approved_swap_owned($1,$2,$3) AS result",[approval,args,meta]);
    const second = b!.unsafe("SELECT public.reserve_approved_swap_owned($1,$2,$3) AS result",[approval,args,meta]).execute();
    await blockedByRowLock();
    await a!.unsafe("COMMIT");
    const other = (await second)[0]?.result;
    expect(first[0]?.result.created).toBe(true);
    expect(other.created).toBe(false);
    expect(other.id).toBe(first[0]?.result.id);
    expect(typeof first[0]?.result.token).toBe("string");
    expect(other.token).toBeUndefined();
    expect((await control!.unsafe("SELECT count(*)::integer AS n FROM public.swap_sends WHERE approval_id=$1",[approval]))[0]?.n).toBe(1);
  });

  test("reset, permission and deposit keep three immutable signed artifacts", async () => {
    const id = crypto.randomUUID();
    await control!.unsafe("INSERT INTO public.swap_sends(id,user_id,status,from_asset,from_address) VALUES($1,$2,'signing','ETH.USDC','step-pocket')",[id,user]);
    const expires = new Date(Date.now()+900_000).toISOString();
    await expect(control!.unsafe("SELECT public.record_swap_payment($1,'txid','unowned','bytes','ethereum','step-pocket',$2,99)",[id,expires])).rejects.toThrow();
    const signer=(await control!.unsafe("SELECT public.assign_swap_signer($1) AS result",[id]))[0]?.result;
    for (const [i,step] of ["reset_txid","approve_txid","txid"].entries()) {
      expect((await control!.unsafe("SELECT public.record_swap_payment_owned($1,$2,$3,$4,$5,'ethereum','step-pocket',$6,$7) AS ok",[id,signer.token,step,`hash-${i}`,`bytes-${i}`,expires,100+i]))[0]?.ok).toBe(true);
    }
    const rows = await control!.unsafe("SELECT step,raw FROM public.swap_payment_evidence WHERE swap_id=$1 ORDER BY nonce",[id]);
    expect(rows.map(r => r.raw)).toEqual(["bytes-0","bytes-1","bytes-2"]);
    expect((await control!.unsafe("SELECT public.record_swap_payment_owned($1,$2,'txid','new-hash','new-bytes','ethereum','step-pocket',$3,102) AS ok",[id,signer.token,expires]))[0]?.ok).toBe(false);
    await expect(control!.unsafe("UPDATE public.swap_payment_evidence SET raw='replacement' WHERE swap_id=$1",[id])).rejects.toThrow("cannot change");
  });

  for (const tsdFirst of [true,false]) test(`TSD/swap competing nonce: ${tsdFirst ? "TSD" : "swap"} wins, the other cannot broadcast`, async () => {
    const f = await fixture(true), id = crypto.randomUUID();
    const lease = new Date(Date.now()+90_000).toISOString(), expires = new Date(Date.now()+900_000).toISOString();
    await control!.unsafe("SELECT public.authorize_tsd_route($1,$2)",[f.rid,user]);
    await control!.unsafe("UPDATE public.tsd_routes SET stage='minting',working_until=$1,usdc_amount=350 WHERE id=$2",[lease,f.rid]);
    await control!.unsafe("INSERT INTO public.swap_sends(id,user_id,status,from_asset,from_address) VALUES($1,$2,'signing','ETH.USDC','evm-pocket')",[id,user]);
    const signer=(await control!.unsafe("SELECT public.assign_swap_signer($1) AS result",[id]))[0]?.result;
    const nonce = tsdFirst ? 1001 : 1002;
    const tsdSql = "SELECT public.record_tsd_signed_payment($1,$2,$3,'usdc','usdc-hash','usdc-bytes',$4) AS ok";
    const swapSql = "SELECT public.record_swap_payment_owned($1,$4,'txid','swap-hash','swap-bytes','ethereum','evm-pocket',$2,$3) AS ok";
    const tsdArgs = [f.rid,user,lease,nonce], swapArgs = [id,expires,nonce,signer.token];
    await a!.unsafe("BEGIN");
    expect((await a!.unsafe(tsdFirst ? tsdSql : swapSql,tsdFirst ? tsdArgs : swapArgs))[0]?.ok).toBe(true);
    const second = b!.unsafe(tsdFirst ? swapSql : tsdSql,tsdFirst ? swapArgs : tsdArgs).then(()=>false,()=>true);
    await blockedByRowLock();
    await a!.unsafe("COMMIT");
    expect(await second).toBe(true);
  });

  test("expired or stolen swap signer cannot add a new payment, but identical saved bytes remain adoptable", async () => {
    const id=crypto.randomUUID(), token=crypto.randomUUID(), expires=new Date(Date.now()+900_000).toISOString();
    await control!.unsafe("INSERT INTO public.swap_sends(id,user_id,status,from_asset,from_address,signing_token,signing_until) VALUES($1,$2,'signing','ETH.USDC','owned-pocket',$3,now()-interval '1 second')",[id,user,token]);
    await expect(control!.unsafe("SELECT public.record_swap_payment_owned($1,$2,'txid','hash','bytes','ethereum','owned-pocket',$3,NULL)",[id,token,expires])).rejects.toThrow("ownership ended");
    expect((await control!.unsafe("SELECT count(*)::integer n FROM public.swap_payment_evidence WHERE swap_id=$1",[id]))[0]?.n).toBe(0);
    const live=crypto.randomUUID(), liveToken=crypto.randomUUID();
    await control!.unsafe("INSERT INTO public.swap_sends(id,user_id,status,from_asset,from_address,signing_token,signing_until) VALUES($1,$2,'signing','ETH.USDC','live-pocket',$3,now()+interval '1 minute')",[live,user,liveToken]);
    await expect(control!.unsafe("SELECT public.record_swap_payment_owned($1,$2,'txid','hash','bytes','ethereum','live-pocket',$3,NULL)",[live,token,expires])).rejects.toThrow("ownership ended");
    expect((await control!.unsafe("SELECT public.record_swap_payment_owned($1,$2,'approve_txid','hash','bytes','ethereum','live-pocket',$3,NULL) ok",[live,liveToken,expires]))[0]?.ok).toBe(true);
    await control!.unsafe("UPDATE public.swap_sends SET status='unknown' WHERE id=$1",[live]);
    expect((await control!.unsafe("SELECT public.record_swap_payment_owned($1,$2,'approve_txid','hash','bytes','ethereum','live-pocket',$3,NULL) ok",[live,token,expires]))[0]?.ok).toBe(true);
    await expect(control!.unsafe("UPDATE public.swap_sends SET signing_token=$1 WHERE id=$2",[token,live])).rejects.toThrow("cannot be replaced");
  });

  test("SG1 initial TSD child captures the live parent lease before same-owner renewal", async () => {
    const f=await fixture();
    await control!.unsafe("SELECT public.authorize_tsd_route($1,$2)",[f.rid,user]);
    const lease=new Date(Date.now()+90_000).toISOString();
    await control!.unsafe("UPDATE public.tsd_routes SET stage='swapping',working_until=$1,usdc_amount=350 WHERE id=$2",[lease,f.rid]);
    const args={_user_id:user,_link_id:link,_protocol:"thorchain",_pocket:"CHILD_TEST",_from_asset:"ETH.USDC",_to_asset:"BTC.BTC",_amount_in:350,_amount_usd:350,_expected_out:0.007,_min_out:0.0069,_from_address:"evm-pocket",_destination:"coin-pocket",_vault:"vault",_router:"",_memo:"memo",_per_swap_max_usd:1000,_daily_max_usd:10000,_route_id:f.rid};
    const first=(await control!.unsafe("SELECT public.reserve_swap_send_owned($1) AS result",[args]))[0]?.result;
    expect(first.created).toBe(true);
    expect(Date.parse(first.until)).toBe(Date.parse(lease));
    const child=(await control!.unsafe("SELECT parent_working_until FROM public.swap_sends WHERE id=$1",[first.id]))[0];
    expect(Math.abs(Date.parse(String(child?.parent_working_until))-Date.parse(lease))).toBeLessThan(1000);
    const renewed=(await control!.unsafe("SELECT public.assign_swap_signer($1,$2) AS result",[first.id,first.token]))[0]?.result;
    expect(renewed.token).toBe(first.token);
    expect(Date.parse(renewed.until)).toBeGreaterThan(Date.parse(lease));
    await control!.unsafe("UPDATE public.tsd_routes SET stage='failed' WHERE id=$1",[f.rid]);
    await expect(control!.unsafe("SELECT public.assign_swap_signer($1,$2)",[first.id,first.token])).rejects.toThrow("no live approved parent");
  });

  test("SG1 renews only the same live signer and never revives an expired one", async () => {
    const id=crypto.randomUUID();
    await control!.unsafe("INSERT INTO public.swap_sends(id,user_id,status,from_asset,from_address) VALUES($1,$2,'signing','ETH.USDC','renew-pocket')",[id,user]);
    const first=(await control!.unsafe("SELECT public.assign_swap_signer($1) AS result",[id]))[0]?.result;
    const renewed=(await control!.unsafe("SELECT public.assign_swap_signer($1,$2) AS result",[id,first.token]))[0]?.result;
    expect(renewed.token).toBe(first.token);
    expect(renewed.created).toBe(false);
    expect(Date.parse(renewed.until)).toBeGreaterThanOrEqual(Date.parse(first.until));
    await expect(control!.unsafe("SELECT public.assign_swap_signer($1,$2)",[id,crypto.randomUUID()])).rejects.toThrow("Cannot take over");
    const expired=crypto.randomUUID(), expiredToken=crypto.randomUUID();
    await control!.unsafe("INSERT INTO public.swap_sends(id,user_id,status,from_asset,from_address,signing_token,signing_until) VALUES($1,$2,'signing','ETH.USDC','expired-pocket',$3,now()-interval '1 second')",[expired,user,expiredToken]);
    await expect(control!.unsafe("SELECT public.assign_swap_signer($1,$2)",[expired,expiredToken])).rejects.toThrow("revive");
    await expect(control!.unsafe("UPDATE public.swap_sends SET signing_until=now() WHERE id=$1",[id])).rejects.toThrow("shortened");
  });

  test("timeout cleanup keeps reset-only and approval-only evidence unknown, not failed", async () => {
    for (const step of ["reset_txid","approve_txid"]) {
      const id=crypto.randomUUID();
      await control!.unsafe(`INSERT INTO public.swap_sends(id,user_id,status,pocket,from_asset,from_address,created_at,${step}) VALUES($1,$2,'signing','EVM','ETH.USDC','timeout-pocket',now()-interval '11 minutes','permission-hash')`,[id,user]);
      await control!.unsafe("SELECT public.reserve_swap_send($1,$2,'thorchain',$3,'BTC.BTC','ETH.ETH',1,1,1,1,'btc','evm','vault','','memo',1000,100000,NULL)",[user,link,`different-${step}`]);
      expect((await control!.unsafe("SELECT status FROM public.swap_sends WHERE id=$1",[id]))[0]?.status).toBe("unknown");
    }
  });

  test("fresh fee-snapshot guard includes inherited approvals and never permits replacement", async () => {
    for (const origin of ["standalone","ai","dex","hype"]) {
      const id=crypto.randomUUID(), parent=crypto.randomUUID(), inherited=crypto.randomUUID();
      await control!.begin(async tx => {
        await tx.unsafe(`INSERT INTO public.tsd_routes(id,user_id,link_id,approval_origin,stage,direction,coin,coin_asset,amount_in,amount_usd,shown_usdc,shown_out,txc_address,evm_address,coin_address,parent_id,approval_id,created_at)
          VALUES($1,$2,$3,$4,'reserved','buy','BTC','BTC.BTC',350,350,350,0.0076,'txc-pocket','evm-pocket','coin-pocket',$5,$6,transaction_timestamp())`,[id,user,link,origin==="ai" ? "standalone" : origin,["dex","hype"].includes(origin) ? parent : null,["dex","hype"].includes(origin) ? inherited : null]);
        if (origin==="ai") await tx.unsafe("UPDATE public.tsd_routes SET approval_origin='ai',ai_move_id=$1 WHERE id=$2",[crypto.randomUUID(),id]);
        const rows=await tx.unsafe("UPDATE public.tsd_routes SET fee_eth_hold=0.001,fee_txc_hold=0.01,fee_hold_initialized_at=transaction_timestamp() WHERE id=$1 RETURNING fee_eth_hold,fee_txc_hold",[id]);
        expect(Number(rows[0]?.fee_eth_hold)).toBe(0.001);
        expect(Number(rows[0]?.fee_txc_hold)).toBe(0.01);
      });
      await expect(control!.unsafe("UPDATE public.tsd_routes SET fee_eth_hold=0.002 WHERE id=$1",[id])).rejects.toThrow("already fixed");
    }
  });

  test("OP1 closure A returns the single eligible swap and retains permission evidence", async () => {
    const id=crypto.randomUUID();
    await control!.unsafe("INSERT INTO public.swap_sends(id,user_id,status,from_asset,from_address,signing_until,approve_txid) VALUES($1,$2,'unknown','ETH.USDC','permission-pocket',now()-interval '1 second','permission-hash')",[id,user]);
    const closed=(await control!.unsafe("SELECT public.admin_close_unsigned_swap($1,$2) AS result",[id,user]))[0]?.result;
    expect(closed.id).toBe(id);
    expect(closed.approve_txid).toBe("permission-hash");
    const row=(await control!.unsafe("SELECT status,approve_txid FROM public.swap_sends WHERE id=$1",[id]))[0];
    expect(row?.status).toBe("failed");
    expect(row?.approve_txid).toBe("permission-hash");
  });

  test("OP1 closure A refuses a hash, txid evidence, live signer or wrong member", async () => {
    for (const kind of ["hash","evidence","live","member"] as const) {
      const id=crypto.randomUUID();
      await control!.unsafe("INSERT INTO public.swap_sends(id,user_id,status,from_asset,from_address,signing_until,txid) VALUES($1,$2,'unknown','ETH.USDC','closure-pocket',$3,$4)",[id,user,kind==="live" ? new Date(Date.now()+60_000).toISOString() : new Date(Date.now()-1000).toISOString(),kind==="hash" ? "deposit-hash" : null]);
      if (kind==="evidence") await control!.unsafe("INSERT INTO public.swap_payment_evidence(swap_id,step,txid,raw) VALUES($1,'txid','deposit-hash','signed-bytes')",[id]);
      await expect(control!.unsafe("SELECT public.admin_close_unsigned_swap($1,$2)",[id,kind==="member" ? crypto.randomUUID() : user])).rejects.toThrow("not eligible");
      expect((await control!.unsafe("SELECT status FROM public.swap_sends WHERE id=$1",[id]))[0]?.status).toBe("unknown");
    }
  });

  test("OP1 closure B closes only an unsigned route with no live child signer", async () => {
    const eligible=await fixture();
    await control!.unsafe("SELECT public.authorize_tsd_route($1,$2)",[eligible.rid,user]);
    await control!.unsafe("UPDATE public.tsd_routes SET stage='sending_tsd',working_until=now()-interval '1 second' WHERE id=$1",[eligible.rid]);
    const closed=(await control!.unsafe("SELECT public.admin_close_unsigned_route($1,$2) AS result",[eligible.rid,user]))[0]?.result;
    expect(closed.id).toBe(eligible.rid);
    expect((await control!.unsafe("SELECT stage FROM public.tsd_routes WHERE id=$1",[eligible.rid]))[0]?.stage).toBe("failed");

    const held=await fixture();
    await control!.unsafe("SELECT public.authorize_tsd_route($1,$2)",[held.rid,user]);
    await control!.unsafe("UPDATE public.tsd_routes SET stage='sending_tsd',working_until=NULL WHERE id=$1",[held.rid]);
    await control!.unsafe("INSERT INTO public.swap_sends(id,user_id,parent_id,status,from_asset,from_address,signing_until) VALUES($1,$2,$3,'failed','ETH.USDC','child-pocket',now()+interval '1 minute')",[crypto.randomUUID(),user,held.rid]);
    await expect(control!.unsafe("SELECT public.admin_close_unsigned_route($1,$2)",[held.rid,user])).rejects.toThrow("not eligible");
    expect((await control!.unsafe("SELECT stage FROM public.tsd_routes WHERE id=$1",[held.rid]))[0]?.stage).toBe("sending_tsd");

    const legacy=await fixture();
    await control!.unsafe("SELECT public.authorize_tsd_route($1,$2)",[legacy.rid,user]);
    // Seed the historical provenance explicitly in the disposable schema; production provenance is immutable.
    await control!.unsafe("ALTER TABLE public.tsd_routes DISABLE TRIGGER tsd_route_approval_guard");
    try {
      await control!.unsafe("UPDATE public.tsd_routes SET approval_origin='legacy',stage='sending_tsd',working_until=NULL WHERE id=$1",[legacy.rid]);
    } finally {
      await control!.unsafe("ALTER TABLE public.tsd_routes ENABLE TRIGGER tsd_route_approval_guard");
    }
    await expect(control!.unsafe("SELECT public.admin_close_unsigned_route($1,$2)",[legacy.rid,user])).rejects.toThrow("not eligible");
    expect((await control!.unsafe("SELECT stage FROM public.tsd_routes WHERE id=$1",[legacy.rid]))[0]?.stage).toBe("sending_tsd");
  });

  for (const cancelWins of [true,false]) test(`changed-price cancellation race: ${cancelWins ? "cancel" : "approval"} wins`, async () => {
    const f=await fixture(), rev=crypto.randomUUID();
    await control!.unsafe("SELECT public.authorize_tsd_route($1,$2)",[f.rid,user]);
    await control!.unsafe("UPDATE public.tsd_routes SET stage='needs_ok',fresh_out=0.007,resume_stage='swapping',usdc_amount=350 WHERE id=$1",[f.rid]);
    await control!.unsafe(`INSERT INTO public.send_approvals(id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,status,expires_at,needs_pin,needs_tap,tap_verified_at,meta)
      SELECT $1,user_id,link_id,'swap_out',id,'tsd_route:revision','USDC',350,evm_address,coin_address,'approved',now()+interval '15 minutes',false,true,now(),public.tsd_revision_terms(jsonb_populate_record(NULL::public.tsd_routes,to_jsonb(r)||jsonb_build_object('approved_fresh_out',0.007))) FROM public.tsd_routes r WHERE id=$2`,[rev,f.rid]);
    await control!.unsafe("UPDATE public.tsd_routes SET revision_approval_id=$1,approved_fresh_out=0.007 WHERE id=$2",[rev,f.rid]);
    const stop="UPDATE public.tsd_routes SET stage='kept_usdc' WHERE id=$1 AND stage='needs_ok' RETURNING id";
    const approve="SELECT public.authorize_tsd_route($1,$2) ok";
    await a!.unsafe("BEGIN");
    await a!.unsafe("SELECT id FROM public.tsd_routes WHERE id=$1 FOR UPDATE",[f.rid]);
    const second=b!.unsafe(cancelWins ? approve : stop,cancelWins ? [f.rid,user] : [f.rid]).execute().then(rows=>({rows,error:null}),error=>({rows:null,error:String(error.message)}));
    await blockedByRowLock();
    const first=await a!.unsafe(cancelWins ? stop : approve,cancelWins ? [f.rid] : [f.rid,user]);
    await a!.unsafe("COMMIT");
    const other=await second;
    if (cancelWins) {
      expect(first.length).toBe(1);
      expect(other.error).toBe("TSD authorization evidence is invalid");
      expect((await control!.unsafe("SELECT status FROM public.send_approvals WHERE id=$1",[rev]))[0]?.status).toBe("approved");
    } else { expect(first[0]?.ok).toBe(true); expect(other.error).toBeNull(); expect(other.rows?.length).toBe(0); }
  });

  test("capacity: two 60-coin payments cannot both claim 100, but the exact 40 remainder succeeds", async () => {
    const first=crypto.randomUUID(),second=crypto.randomUUID(),sessionA=crypto.randomUUID(),sessionB=crypto.randomUUID();
    const holdsA=await beginCapacity(a!,sessionA);
    await a!.unsafe("BEGIN");
    await acquireCapacity(a!,first,holdsA);
    const competingObservation=b!.unsafe("SELECT public.begin_asset_capacity($1,'BTC.BTC','pocket',$2) AS ok",[user,sessionB]).execute();
    await blockedByRowLock();
    await a!.unsafe("COMMIT");
    expect((await competingObservation)[0]?.ok).toBe(true);
    const holdsB=[{phase:"input",asset:"BTC.BTC",source_address:"pocket",amount:"60",observed_balance:"100",session:sessionB}];
    await expect(acquireCapacity(b!,second,holdsB)).rejects.toThrow("already committed");
    await acquireCapacity(b!,second,holdsB.map(h=>({...h,amount:"40"})));
    expect(Number((await control!.unsafe("SELECT sum(amount) total FROM public.asset_capacity_holds WHERE released_at IS NULL"))[0]?.total)).toBe(100);
  });

  test("capacity: principal and fees on the same owner are summed, and final release invalidates stale observations", async () => {
    const owner=crypto.randomUUID();
    const input=await beginCapacity(control!,crypto.randomUUID());
    await acquireCapacity(control!,owner,input);
    const fee=await beginCapacity(control!,crypto.randomUUID());
    await acquireCapacity(control!,owner,fee.map(h=>({...h,phase:"fee",amount:"40"})));
    const extra=await beginCapacity(control!,crypto.randomUUID());
    await expect(acquireCapacity(control!,owner,extra.map(h=>({...h,phase:"extra_fee",amount:"1"})))).rejects.toThrow("already committed");
    expect(Number((await control!.unsafe("SELECT sum(amount) total FROM public.asset_capacity_holds WHERE owner_id=$1 AND released_at IS NULL",[owner]))[0]?.total)).toBe(100);

    const other=crypto.randomUUID();
    await control!.unsafe("SELECT public.release_asset_capacity('race_test',$1,'final outcome')",[owner]);
    await expect(acquireCapacity(control!,other,extra)).rejects.toThrow("observation expired");
    expect(Number((await control!.unsafe("SELECT coalesce(sum(amount),0) total FROM public.asset_capacity_holds WHERE released_at IS NULL"))[0]?.total)).toBe(0);
  });

  test("capacity: mixed-case EVM parent identity and replaceable remaining gas", async () => {
    const f=await fixture(),session=crypto.randomUUID();
    await control!.unsafe("SELECT public.begin_asset_capacity($1,'ETH.ETH','0xABCDEF',$2)",[user,session]);
    const holds=[{phase:"fee_eth",asset:"ETH.ETH",source_address:"0xABCDEF",amount:"0.02",observed_balance:"0.1",session}];
    await acquireCapacity(control!,f.rid,holds,"tsd_route");
    await expect(control!.unsafe("SELECT public.assert_tsd_child_capacity($1,'ETH.ETH','0xabcdef',0.01)",[f.rid])).resolves.toBeDefined();
    const next=crypto.randomUUID();
    await control!.unsafe("SELECT public.begin_asset_capacity($1,'ETH.ETH','0xabcdef',$2)",[user,next]);
    await acquireCapacity(control!,f.rid,holds.map(h=>({...h,amount:"0.005",observed_balance:"0.08",session:next,replace:true})),"tsd_route");
    expect(Number((await control!.unsafe("SELECT amount FROM public.asset_capacity_holds WHERE owner_id=$1 AND phase='fee_eth'",[f.rid]))[0]?.amount)).toBe(0.005);

    const p2p=crypto.randomUUID(),p2pSession=crypto.randomUUID();
    await control!.unsafe("INSERT INTO public.p2p_trades(id,status) VALUES($1,'open')",[p2p]);
    await control!.unsafe("SELECT public.begin_asset_capacity($1,'BTC.BTC','pocket',$2)",[user,p2pSession]);
    await acquireCapacity(control!,p2p,[{phase:"input",asset:"BTC.BTC",source_address:"pocket",amount:"1",observed_balance:"2",session:p2pSession}],"p2p_trade");
    // Audit RS1: the hold must exist under the real owner kind before the trade ends, or the release below proves nothing.
    expect(Number((await control!.unsafe("SELECT coalesce(sum(amount),0) total FROM public.asset_capacity_holds WHERE owner_kind='p2p_trade' AND owner_id=$1 AND released_at IS NULL",[p2p]))[0]?.total)).toBe(1);
    await control!.unsafe("UPDATE public.p2p_trades SET status='released',released_at=now(),release_txid='hash' WHERE id=$1",[p2p]);
    expect(Number((await control!.unsafe("SELECT coalesce(sum(amount),0) total FROM public.asset_capacity_holds WHERE owner_kind='p2p_trade' AND owner_id=$1 AND released_at IS NULL",[p2p]))[0]?.total)).toBe(0);
  });

  test("LR1: an artifact-free failed legacy route changes only its four documented review fields", async () => {
    const rid = await legacyFailedFixture();
    const child = crypto.randomUUID();
    await control!.unsafe("INSERT INTO public.swap_sends(id,user_id,parent_id,status,from_asset,from_address) VALUES($1,$2,$3,'failed','BTC.BTC','child-pocket')", [child,user,rid]);
    const stableRoute = "SELECT to_jsonb(r) - 'working_until' - 'checked_at' - 'updated_at' - 'error' AS stable FROM public.tsd_routes r WHERE id=$1";
    const before = (await control!.unsafe(stableRoute, [rid]))[0]?.stable;
    const childBefore = (await control!.unsafe("SELECT to_jsonb(s) AS stable FROM public.swap_sends s WHERE id=$1", [child]))[0]?.stable;
    const result = (await control!.unsafe("SELECT public.admin_reconcile_legacy_failed_route($1,$2) AS result", [rid,user]))[0]?.result;
    expect(result.id).toBe(rid);
    expect(result.stage).toBe("failed");
    expect((await control!.unsafe(stableRoute, [rid]))[0]?.stable).toEqual(before);
    const first = (await control!.unsafe("SELECT stage,error,working_until,input_final_at,child_final_at FROM public.tsd_routes WHERE id=$1", [rid]))[0];
    expect(first?.stage).toBe("failed");
    expect(first?.error).toContain("Review complete: no recorded payment artifacts or active reserves were found.");
    expect(first?.error).toContain("Original stop: Original insufficient-fee stop");
    expect(first?.working_until).toBeNull();
    expect(first?.input_final_at).toBeNull();
    expect(first?.child_final_at).toBeNull();
    expect((await control!.unsafe("SELECT to_jsonb(s) AS stable FROM public.swap_sends s WHERE id=$1", [child]))[0]?.stable).toEqual(childBefore);
    await control!.unsafe("SELECT public.admin_reconcile_legacy_failed_route($1,$2)", [rid,user]);
    expect((await control!.unsafe("SELECT error FROM public.tsd_routes WHERE id=$1", [rid]))[0]?.error).toBe(first?.error);
    expect((await control!.unsafe("SELECT count(*)::int AS n FROM public.asset_capacity_holds WHERE owner_id=$1", [rid]))[0]?.n).toBe(0);
  });

  test("LR1: installation has effective service-role-only execution privileges", async () => {
    const signature = "public.admin_reconcile_legacy_failed_route(uuid,uuid)";
    for (const role of ["anon","authenticated","service_role"]) {
      const allowed = (await control!.unsafe("SELECT has_function_privilege($1,$2,'EXECUTE') AS allowed", [role,signature]))[0]?.allowed;
      expect(allowed).toBe(role === "service_role");
    }
    for (const role of ["anon","authenticated"]) {
      const rid = await legacyFailedFixture();
      await control!.unsafe(`SET ROLE ${role}`);
      try {
        await expect(control!.unsafe("SELECT public.admin_reconcile_legacy_failed_route($1,$2)", [rid,user])).rejects.toThrow("permission denied");
      } finally { await control!.unsafe("RESET ROLE"); }
      expect((await control!.unsafe("SELECT error FROM public.tsd_routes WHERE id=$1", [rid]))[0]?.error).toBe("Original insufficient-fee stop");
    }
    const rid = await legacyFailedFixture();
    await control!.unsafe("SET ROLE service_role");
    try {
      expect((await control!.unsafe("SELECT public.admin_reconcile_legacy_failed_route($1,$2) AS result", [rid,user]))[0]?.result.id).toBe(rid);
    } finally { await control!.unsafe("RESET ROLE"); }
  });

  test("LR1: route artifacts, approvals, gas, active reserves, workers and wrong members are refused", async () => {
    const wrongMember = await legacyFailedFixture();
    await expect(control!.unsafe("SELECT public.admin_reconcile_legacy_failed_route($1,$2)", [wrongMember,crypto.randomUUID()])).rejects.toThrow("not eligible");

    for (const kind of ["hash","raw","worker"] as const) {
      const artifact = await legacyFailedFixture();
      await control!.unsafe("ALTER TABLE public.tsd_routes DISABLE TRIGGER tsd_route_approval_guard");
      await control!.unsafe("ALTER TABLE public.tsd_routes DISABLE TRIGGER tsd_signed_evidence_guard");
      try {
        if (kind === "hash") await control!.unsafe("UPDATE public.tsd_routes SET tsd_txid='historical-hash' WHERE id=$1", [artifact]);
        if (kind === "raw") await control!.unsafe("UPDATE public.tsd_routes SET tsd_raw='historical-signed-bytes' WHERE id=$1", [artifact]);
        if (kind === "worker") await control!.unsafe("UPDATE public.tsd_routes SET working_until=now()+interval '1 minute' WHERE id=$1", [artifact]);
      } finally {
        await control!.unsafe("ALTER TABLE public.tsd_routes ENABLE TRIGGER tsd_signed_evidence_guard");
        await control!.unsafe("ALTER TABLE public.tsd_routes ENABLE TRIGGER tsd_route_approval_guard");
      }
      const before = (await control!.unsafe("SELECT to_jsonb(r) AS stable FROM public.tsd_routes r WHERE id=$1", [artifact]))[0]?.stable;
      await expect(control!.unsafe("SELECT public.admin_reconcile_legacy_failed_route($1,$2)", [artifact,user])).rejects.toThrow("not eligible");
      expect((await control!.unsafe("SELECT to_jsonb(r) AS stable FROM public.tsd_routes r WHERE id=$1", [artifact]))[0]?.stable).toEqual(before);
    }

    const approved = await legacyFailedFixture();
    await control!.unsafe("INSERT INTO public.send_approvals(id,user_id,ref_id,status) VALUES($1,$2,$3,'cancelled')", [crypto.randomUUID(),user,approved]);
    await expect(control!.unsafe("SELECT public.admin_reconcile_legacy_failed_route($1,$2)", [approved,user])).rejects.toThrow("not eligible");

    const gas = await legacyFailedFixture();
    await control!.unsafe("INSERT INTO public.gas_topups(route_id,status) VALUES($1,'sent')", [gas]);
    await expect(control!.unsafe("SELECT public.admin_reconcile_legacy_failed_route($1,$2)", [gas,user])).rejects.toThrow("not eligible");

    const held = await legacyFailedFixture();
    await control!.unsafe("INSERT INTO public.asset_capacity_holds(user_id,owner_kind,owner_id,phase,asset,source_address,amount,observed_balance) VALUES($1,'tsd_route',$2,'input','BTC.BTC','pocket',10,10)", [user,held]);
    await expect(control!.unsafe("SELECT public.admin_reconcile_legacy_failed_route($1,$2)", [held,user])).rejects.toThrow("not eligible");
    expect((await control!.unsafe("SELECT released_at FROM public.asset_capacity_holds WHERE owner_id=$1", [held]))[0]?.released_at).toBeNull();
  });

  test("LR1: any child hash, evidence, direct or referenced approval, reserve or live signer blocks certification", async () => {
    for (const kind of ["hash","evidence","approval","direct_approval","live","token","hold"] as const) {
      const rid = await legacyFailedFixture(), child = crypto.randomUUID();
      const directApproval = kind === "direct_approval" ? crypto.randomUUID() : null;
      if (directApproval) await control!.unsafe("INSERT INTO public.send_approvals(id,user_id,ref_id,status) VALUES($1,$2,$3,'cancelled')", [directApproval,user,crypto.randomUUID()]);
      await control!.unsafe("INSERT INTO public.swap_sends(id,user_id,parent_id,status,from_asset,from_address,signing_until,signing_token,txid,approval_id) VALUES($1,$2,$3,'failed','BTC.BTC','child-pocket',$4,$5,$6,$7)", [child,user,rid,kind==="live" ? new Date(Date.now()+60_000).toISOString() : null,kind==="token" ? crypto.randomUUID() : null,kind==="hash" ? "child-hash" : null,directApproval]);
      if (kind === "evidence") await control!.unsafe("INSERT INTO public.swap_payment_evidence(swap_id,step,txid,raw) VALUES($1,'txid','child-hash','signed-bytes')", [child]);
      if (kind === "approval") await control!.unsafe("INSERT INTO public.send_approvals(id,user_id,ref_id,status) VALUES($1,$2,$3,'cancelled')", [crypto.randomUUID(),user,child]);
      if (kind === "hold") await control!.unsafe("INSERT INTO public.asset_capacity_holds(user_id,owner_kind,owner_id,phase,asset,source_address,amount,observed_balance) VALUES($1,'swap_send',$2,'input','BTC.BTC','child-pocket',10,10)", [user,child]);
      const before = (await control!.unsafe("SELECT to_jsonb(r) AS stable FROM public.tsd_routes r WHERE id=$1", [rid]))[0]?.stable;
      await expect(control!.unsafe("SELECT public.admin_reconcile_legacy_failed_route($1,$2)", [rid,user])).rejects.toThrow("not eligible");
      expect((await control!.unsafe("SELECT to_jsonb(r) AS stable FROM public.tsd_routes r WHERE id=$1", [rid]))[0]?.stable).toEqual(before);
      if (kind === "hold") expect((await control!.unsafe("SELECT released_at FROM public.asset_capacity_holds WHERE owner_id=$1", [child]))[0]?.released_at).toBeNull();
    }
  });

  test("LR1: certification waits for the route-creation advisory lock", async () => {
    const rid = await legacyFailedFixture();
    await a!.unsafe("BEGIN");
    await a!.unsafe("SELECT pg_advisory_xact_lock(hashtext('swap_send:'||$1::text))", [user]);
    const second = b!.unsafe("SELECT public.admin_reconcile_legacy_failed_route($1,$2) AS result", [rid,user]).execute();
    await blockedByRowLock();
    expect((await control!.unsafe("SELECT error FROM public.tsd_routes WHERE id=$1", [rid]))[0]?.error).toBe("Original insufficient-fee stop");
    await a!.unsafe("COMMIT");
    expect((await second)[0]?.result.id).toBe(rid);
  });

  test("CP4: reproduced alias ambiguity is fixed without allowing missing or increased capacity", async () => {
    const f = await fixture();
    const input = await beginCapacity(control!, crypto.randomUUID());
    await acquireCapacity(control!, f.rid, input, "tsd_route");
    const expected = [{ phase: "input", asset: "BTC.BTC", source_address: "pocket", amount: "60" }];
    // The final existence query collides even though this hold was acquired correctly.
    await expect(control!.unsafe("SELECT public.reconcile_tsd_route_capacity($1,$2)", [f.rid, control!.json(expected)]))
      .rejects.toThrow('column reference "h.owner_kind" is ambiguous');
    const original = productionFunction("reconcile_tsd_route_capacity");
    try {
      await control!.unsafe(readFileSync("scripts/tsd-capacity-alias-repair.sql", "utf8"));
      await expect(control!.unsafe("SELECT public.reconcile_tsd_route_capacity($1,$2)", [f.rid, control!.json(expected)]))
        .resolves.toBeDefined();
      expect(Number((await control!.unsafe("SELECT amount FROM public.asset_capacity_holds WHERE owner_id=$1 AND released_at IS NULL", [f.rid]))[0]?.amount)).toBe(60);
      await expect(control!.unsafe("SELECT public.reconcile_tsd_route_capacity($1,$2)", [f.rid, control!.json(expected.map(h => ({ ...h, amount: "61" })))]))
        .rejects.toThrow("must be acquired before reconciliation");
      await expect(control!.unsafe("SELECT public.reconcile_tsd_route_capacity($1,$2)", [f.rid, control!.json([...expected, { ...expected[0]!, phase: "missing_fee", amount: "1" }])]))
        .rejects.toThrow("capacity is missing");
      // Failed checks are atomic and must not release or enlarge the input hold.
      expect(Number((await control!.unsafe("SELECT amount FROM public.asset_capacity_holds WHERE owner_id=$1 AND released_at IS NULL", [f.rid]))[0]?.amount)).toBe(60);
      const observer = crypto.randomUUID();
      await control!.unsafe("SELECT public.begin_asset_capacity($1,'BTC.BTC','pocket',$2)", [user, observer]);
      await control!.unsafe("SELECT public.reconcile_tsd_route_capacity($1,$2)", [f.rid, control!.json(expected.map(h => ({ ...h, amount: "40" })))]);
      expect(Number((await control!.unsafe("SELECT amount FROM public.asset_capacity_holds WHERE owner_id=$1 AND released_at IS NULL", [f.rid]))[0]?.amount)).toBe(40);
      expect((await control!.unsafe("SELECT count(*)::int AS n FROM public.asset_capacity_sessions WHERE token=$1", [observer]))[0]?.n).toBe(0);
      const other = await fixture();
      const otherInput = await beginCapacity(control!, crypto.randomUUID());
      await acquireCapacity(control!, other.rid, otherInput.map(h => ({ ...h, amount: "10" })), "tsd_route");
      await control!.unsafe("SELECT public.reconcile_tsd_route_capacity($1,'[]'::jsonb)", [f.rid]);
      expect((await control!.unsafe("SELECT count(*)::int AS n FROM public.asset_capacity_holds WHERE owner_id=$1 AND released_at IS NULL", [f.rid]))[0]?.n).toBe(0);
      expect(Number((await control!.unsafe("SELECT amount FROM public.asset_capacity_holds WHERE owner_id=$1 AND released_at IS NULL", [other.rid]))[0]?.amount)).toBe(10);
    } finally {
      await control!.unsafe(original);
    }
  });

  test("EVM bridge: signed evidence needs both live claims, then adopts only identical bytes", async () => {
    const f = await bridgeFixture(), signer = crypto.randomUUID();
    const txid = `0x${"a".repeat(64)}`;
    const args = [f.id,f.claim,"ethereum",f.from,"0","300000","2","1",77,txid,"0xraw",f.key,signer];
    const sql = "SELECT public.record_evm_bridge_payment($1,$2,'origin',$3,$4,'0x1234',$5,$6,$7,$8,$9,$10,$11,$12,$13) AS ok";
    await expect(control!.unsafe(sql,args)).rejects.toThrow("signer ownership ended");
    await control!.unsafe("INSERT INTO public.evm_sign_locks(lock_key,token,expires_at) VALUES($1,$2,now()+interval '1 minute')",[f.key,signer]);
    expect((await control!.unsafe(sql,args))[0]?.ok).toBe(true);
    expect((await control!.unsafe(sql,args))[0]?.ok).toBe(true);
    const changed=[...args]; changed[9]=`0x${"b".repeat(64)}`; changed[10]="0xchanged";
    expect((await control!.unsafe(sql,changed))[0]?.ok).toBe(false);
    await control!.unsafe("UPDATE public.evm_sign_locks SET expires_at=now()-interval '1 second' WHERE lock_key=$1",[f.key]);
    const second=await bridgeFixture();
    const stale=[second.id,second.claim,"ethereum",second.from,"0","300000","2","1",78,`0x${"c".repeat(64)}`,"0xraw",second.key,signer];
    await expect(control!.unsafe(sql,stale)).rejects.toThrow("signer ownership ended");
    expect((await control!.unsafe("SELECT count(*)::int n FROM public.evm_bridge_payment_evidence WHERE transfer_id=$1",[second.id]))[0]?.n).toBe(0);
  });

  test("EVM bridge: a stale worker cannot recreate a released capacity hold", async () => {
    const f=await bridgeFixture(), session=crypto.randomUUID();
    expect((await control!.unsafe("SELECT public.begin_asset_capacity($1,'ETH.ETH',$2,$3) AS ok",[user,f.from,session]))[0]?.ok).toBe(true);
    const holds=[{phase:"fee_origin",asset:"ETH.ETH",source_address:f.from,amount:"1",observed_balance:"10",session}];
    await expect(control!.unsafe("SELECT public.acquire_evm_bridge_capacity($1,$2,$3)",[f.id,crypto.randomUUID(),control!.json(holds)])).rejects.toThrow("ownership ended");
    await control!.unsafe("SELECT public.acquire_evm_bridge_capacity($1,$2,$3)",[f.id,f.claim,control!.json(holds)]);
    expect(Number((await control!.unsafe("SELECT amount FROM public.asset_capacity_holds WHERE owner_id=$1 AND released_at IS NULL",[f.id]))[0]?.amount)).toBe(1);
    await control!.unsafe("UPDATE public.evm_bridge_transfers SET status='failed' WHERE id=$1",[f.id]);
    expect((await control!.unsafe("SELECT count(*)::int n FROM public.asset_capacity_holds WHERE owner_id=$1 AND released_at IS NULL",[f.id]))[0]?.n).toBe(0);
    const nextSession=crypto.randomUUID();
    await control!.unsafe("SELECT public.begin_asset_capacity($1,'ETH.ETH',$2,$3)",[user,f.from,nextSession]);
    await expect(control!.unsafe("SELECT public.acquire_evm_bridge_capacity($1,$2,$3)",[f.id,f.claim,control!.json([{...holds[0],session:nextSession}])])).rejects.toThrow("ownership ended");
    expect((await control!.unsafe("SELECT count(*)::int n FROM public.asset_capacity_holds WHERE owner_id=$1 AND released_at IS NULL",[f.id]))[0]?.n).toBe(0);
  });

  test("EVM bridge: existing swap evidence blocks the same pocket nonce", async () => {
    const f=await bridgeFixture(), swap=crypto.randomUUID(), signer=crypto.randomUUID();
    await control!.unsafe("INSERT INTO public.evm_sign_locks(lock_key,token,expires_at) VALUES($1,$2,now()+interval '1 minute')",[f.key,signer]);
    await control!.unsafe("INSERT INTO public.swap_payment_evidence(swap_id,step,user_id,network,source_address,txid,raw,nonce,quote_expires_at) VALUES($1,'txid',$2,'ethereum',$3,$4,'0xswap',88,now()+interval '1 minute')",[swap,user,f.from,`0x${"d".repeat(64)}`]);
    await expect(control!.unsafe("SELECT public.record_evm_bridge_payment($1,$2,'origin','ethereum',$3,'0x1234','0','300000','2','1',88,$4,'0xraw',$5,$6)",[f.id,f.claim,f.from,`0x${"e".repeat(64)}`,f.key,signer])).rejects.toThrow("Nonce already carries payment evidence");
    expect((await control!.unsafe("SELECT count(*)::int n FROM public.evm_bridge_payment_evidence WHERE transfer_id=$1",[f.id]))[0]?.n).toBe(0);
  });


  test("EVM bridge: review and fenced resume keep capacity until verified terminal settlement", async () => {
    const f = await bridgeFixture(), session = crypto.randomUUID();
    const holds = await beginCapacity(control!,session);
    await control!.unsafe("SELECT public.acquire_evm_bridge_capacity($1,$2,$3)",[f.id,f.claim,control!.json(holds)]);
    await control!.unsafe("UPDATE public.evm_bridge_transfers SET status='needs_review',review_resume_stage='ready',read_retry='{\"requote\":3}',error='Temporary service failure' WHERE id=$1",[f.id]);
    expect((await control!.unsafe("SELECT released_at FROM public.asset_capacity_holds WHERE owner_id=$1",[f.id]))[0]?.released_at).toBeNull();
    const resumed = await control!.unsafe("UPDATE public.evm_bridge_transfers SET status='ready',review_resume_stage=NULL,read_retry='{}',attempt_count=0,next_attempt_at=now() WHERE id=$1 AND claim_token=$2 AND status='needs_review' AND working_until>now() RETURNING id",[f.id,f.claim]);
    expect(resumed.length).toBe(1);
    expect((await control!.unsafe("SELECT released_at FROM public.asset_capacity_holds WHERE owner_id=$1",[f.id]))[0]?.released_at).toBeNull();
    await control!.unsafe("UPDATE public.evm_bridge_transfers SET status='done' WHERE id=$1",[f.id]);
    expect((await control!.unsafe("SELECT released_at FROM public.asset_capacity_holds WHERE owner_id=$1",[f.id]))[0]?.released_at).not.toBeNull();
  });

  test("EVM bridge: BX9 fenced no-burn failure releases every reservation", async () => {
    const f = await bridgeFixture(), session = crypto.randomUUID();
    await control!.unsafe("SELECT public.begin_asset_capacity($1,'BTC.BTC','pocket',$2)", [user, session]);
    const holds = ["input", "fee_reset", "fee_approve", "fee_origin", "fee_destination"].map((phase) => ({ phase, asset: "BTC.BTC", source_address: "pocket", amount: "1", observed_balance: "10", session }));
    await control!.unsafe("SELECT public.acquire_evm_bridge_capacity($1,$2,$3)", [f.id, f.claim, control!.json(holds)]);
    await control!.unsafe("UPDATE public.evm_bridge_transfers SET status='needs_review',review_resume_stage='ready' WHERE id=$1", [f.id]);
    expect((await control!.unsafe("SELECT count(*)::int n FROM public.asset_capacity_holds WHERE owner_id=$1 AND released_at IS NULL", [f.id]))[0]?.n).toBe(5);
    const stale = await control!.unsafe("UPDATE public.evm_bridge_transfers SET status='failed',review_resume_stage=NULL WHERE id=$1 AND claim_token=$2 AND status='needs_review' AND working_until>now() RETURNING id", [f.id, crypto.randomUUID()]);
    expect(stale.length).toBe(0);
    expect((await control!.unsafe("SELECT count(*)::int n FROM public.asset_capacity_holds WHERE owner_id=$1 AND released_at IS NULL", [f.id]))[0]?.n).toBe(5);
    const stopped = await control!.unsafe("UPDATE public.evm_bridge_transfers SET status='failed',review_resume_stage=NULL WHERE id=$1 AND claim_token=$2 AND status='needs_review' AND working_until>now() RETURNING id", [f.id, f.claim]);
    expect(stopped.length).toBe(1);
    expect((await control!.unsafe("SELECT count(*)::int n FROM public.asset_capacity_holds WHERE owner_id=$1 AND released_at IS NULL", [f.id]))[0]?.n).toBe(0);
    expect((await control!.unsafe("SELECT count(*)::int n FROM public.asset_capacity_holds WHERE owner_id=$1 AND release_reason='EVM bridge final: failed'", [f.id]))[0]?.n).toBe(5);
  });

  test("EVM bridge: a superseded or expired review worker cannot resume the row", async () => {
    const f = await bridgeFixture(), next = crypto.randomUUID();
    await control!.unsafe("UPDATE public.evm_bridge_transfers SET status='needs_review',review_resume_stage='origin_sent' WHERE id=$1",[f.id]);
    await a!.unsafe("BEGIN");
    await a!.unsafe("SELECT id FROM public.evm_bridge_transfers WHERE id=$1 FOR UPDATE",[f.id]);
    const stale = b!.unsafe("UPDATE public.evm_bridge_transfers SET status='origin_sent' WHERE id=$1 AND claim_token=$2 AND status='needs_review' AND working_until>now() RETURNING id",[f.id,f.claim]).execute();
    await blockedByRowLock();
    await a!.unsafe("UPDATE public.evm_bridge_transfers SET claim_token=$2,working_until=now()+interval '2 minutes' WHERE id=$1",[f.id,next]);
    await a!.unsafe("COMMIT");
    expect((await stale).length).toBe(0);
    const row = (await control!.unsafe("SELECT status,claim_token FROM public.evm_bridge_transfers WHERE id=$1",[f.id]))[0];
    expect(row?.status).toBe("needs_review");
    expect(row?.claim_token).toBe(next);
    await control!.unsafe("UPDATE public.evm_bridge_transfers SET working_until=now()-interval '1 second' WHERE id=$1",[f.id]);
    expect((await control!.unsafe("UPDATE public.evm_bridge_transfers SET status='origin_sent' WHERE id=$1 AND claim_token=$2 AND status='needs_review' AND working_until>now() RETURNING id",[f.id,next])).length).toBe(0);
  });

  async function unsignedTradeFixture() {
    const trade = crypto.randomUUID(), token = crypto.randomUUID();
    const escrows = [crypto.randomUUID(), crypto.randomUUID()];
    const claim = new Date().toISOString();
    await control!.unsafe("INSERT INTO public.trades(id,status,maker_id,taker_id,settle_started_at,issue_action_token,issue_action_until) VALUES($1,'disputed',$2,$3,now(),$4,now()+interval '10 minutes')", [trade, user, user, token]);
    for (const [index, id] of escrows.entries()) {
      await control!.unsafe("INSERT INTO public.escrows(id,trade_id,leg,funded_amount,claimed_at) VALUES($1,$2,$3,0,$4)", [id, trade, index === 0 ? "tsd" : "usdc", claim]);
      for (const phase of ["input", "fee"]) {
        await control!.unsafe("INSERT INTO public.asset_capacity_holds(user_id,owner_kind,owner_id,phase,asset,source_address,amount,observed_balance) VALUES($1,'escrow',$2,$3,'BTC.BTC','pocket',1,10)", [user, id, phase]);
      }
    }
    return { trade, token, escrows, claim };
  }

  test("QA-0121: unsigned call-off releases only its own principal and fee holds", async () => {
    const f = await unsignedTradeFixture(), unrelated = crypto.randomUUID();
    await control!.unsafe("INSERT INTO public.asset_capacity_holds(user_id,owner_kind,owner_id,phase,asset,source_address,amount,observed_balance) VALUES($1,'race_test',$2,'input','BTC.BTC','pocket',1,10)", [user, unrelated]);
    expect((await control!.unsafe("SELECT public.transition_trade_issue_action($1,$2,'timed_out') AS moved", [f.trade, f.token]))[0]?.moved).toBe(true);
    expect((await control!.unsafe("SELECT status FROM public.trades WHERE id=$1", [f.trade]))[0]?.status).toBe("timed_out");
    expect((await control!.unsafe("SELECT count(*)::int n FROM public.escrows WHERE trade_id=$1 AND claimed_at IS NOT NULL", [f.trade]))[0]?.n).toBe(0);
    expect((await control!.unsafe("SELECT count(*)::int n FROM public.asset_capacity_holds WHERE owner_id=ANY($1) AND released_at IS NOT NULL", [f.escrows]))[0]?.n).toBe(4);
    expect((await control!.unsafe("SELECT released_at FROM public.asset_capacity_holds WHERE owner_id=$1", [unrelated]))[0]?.released_at).toBeNull();
    expect((await control!.unsafe("SELECT public.transition_trade_issue_action($1,$2,'timed_out') AS moved", [f.trade, f.token]))[0]?.moved).toBe(false);
  });

  test("QA-0121: signed or funded evidence refuses cancellation and retains every hold", async () => {
    for (const column of ["release_txid", "sent_raw", "sent_at", "funding_txid", "confirmed_at"]) {
      const f = await unsignedTradeFixture();
      const value = column.endsWith("_at") ? "now()" : "'evidence'";
      await control!.unsafe(`UPDATE public.escrows SET ${column}=${value} WHERE id=$1`, [f.escrows[0]]);
      expect((await control!.unsafe("SELECT public.transition_trade_issue_action($1,$2,'timed_out') AS moved", [f.trade, f.token]))[0]?.moved).toBe(false);
      expect((await control!.unsafe("SELECT status FROM public.trades WHERE id=$1", [f.trade]))[0]?.status).toBe("disputed");
      // The confirmed-leg trigger releases that leg normally; cancellation must not release the other leg.
      expect((await control!.unsafe("SELECT count(*)::int n FROM public.asset_capacity_holds WHERE owner_id=ANY($1) AND released_at IS NULL", [f.escrows]))[0]?.n).toBe(column === "confirmed_at" ? 2 : 4);
      expect((await control!.unsafe("SELECT count(*)::int n FROM public.asset_capacity_holds WHERE owner_id=$1 AND released_at IS NULL", [f.escrows[1]]))[0]?.n).toBe(2);
      await control!.unsafe("DELETE FROM public.trades; DELETE FROM public.escrows; DELETE FROM public.asset_capacity_holds");
    }
  });

  test("QA-0121: cancellation and a late signer are serialized by the evidence row lock", async () => {
    const f = await unsignedTradeFixture();
    await a!.unsafe("BEGIN");
    await a!.unsafe("SELECT id FROM public.escrows WHERE id=$1 FOR UPDATE", [f.escrows[0]]);
    const cancelling = b!.unsafe("SELECT public.transition_trade_issue_action($1,$2,'timed_out') AS moved", [f.trade, f.token]).execute();
    await blockedByRowLock();
    await a!.unsafe("UPDATE public.escrows SET release_txid='signed-first',sent_raw='raw',sent_at=now() WHERE id=$1", [f.escrows[0]]);
    await a!.unsafe("COMMIT");
    expect((await cancelling)[0]?.moved).toBe(false);
    expect((await control!.unsafe("SELECT status FROM public.trades WHERE id=$1", [f.trade]))[0]?.status).toBe("disputed");
    expect((await control!.unsafe("SELECT count(*)::int n FROM public.asset_capacity_holds WHERE owner_id=ANY($1) AND released_at IS NULL", [f.escrows]))[0]?.n).toBe(4);
  });

  test("QA-0121: a fenced late signer cannot save evidence after unsigned cancellation", async () => {
    const f = await unsignedTradeFixture();
    expect((await control!.unsafe("SELECT public.transition_trade_issue_action($1,$2,'timed_out') AS moved", [f.trade, f.token]))[0]?.moved).toBe(true);
    const saved = await a!.unsafe("UPDATE public.escrows SET release_txid='too-late',sent_raw='raw',sent_at=now() WHERE id=$1 AND claimed_at=$2 AND release_txid IS NULL RETURNING id", [f.escrows[0], f.claim]);
    expect(saved.length).toBe(0);
    expect((await control!.unsafe("SELECT release_txid FROM public.escrows WHERE id=$1", [f.escrows[0]]))[0]?.release_txid).toBeNull();
  });

  test("QA-0121: private reconciliation releases an existing unsigned cancelled trade only for its member", async () => {
    const f = await unsignedTradeFixture();
    await control!.unsafe("UPDATE public.trades SET status='timed_out',issue_action_token=NULL,issue_action_until=NULL WHERE id=$1", [f.trade]);
    await control!.unsafe("UPDATE public.escrows SET claimed_at=NULL WHERE trade_id=$1", [f.trade]);
    expect((await control!.unsafe("SELECT public.admin_release_unsigned_escrow_capacity($1,$2) AS released", [f.trade, crypto.randomUUID()]))[0]?.released).toBe(false);
    expect((await control!.unsafe("SELECT count(*)::int n FROM public.asset_capacity_holds WHERE owner_id=ANY($1) AND released_at IS NULL", [f.escrows]))[0]?.n).toBe(4);
    expect((await control!.unsafe("SELECT public.admin_release_unsigned_escrow_capacity($1,$2) AS released", [f.trade, user]))[0]?.released).toBe(true);
    expect((await control!.unsafe("SELECT count(*)::int n FROM public.asset_capacity_holds WHERE owner_id=ANY($1) AND released_at IS NOT NULL", [f.escrows]))[0]?.n).toBe(4);
    expect((await control!.unsafe("SELECT public.admin_release_unsigned_escrow_capacity($1,$2) AS released", [f.trade, user]))[0]?.released).toBe(true);
  });

  test("QA-0121: private reconciliation refuses a live claim or payment evidence", async () => {
    const claimed = await unsignedTradeFixture();
    await control!.unsafe("UPDATE public.trades SET status='timed_out' WHERE id=$1", [claimed.trade]);
    expect((await control!.unsafe("SELECT public.admin_release_unsigned_escrow_capacity($1,$2) AS released", [claimed.trade, user]))[0]?.released).toBe(false);
    expect((await control!.unsafe("SELECT count(*)::int n FROM public.asset_capacity_holds WHERE owner_id=ANY($1) AND released_at IS NULL", [claimed.escrows]))[0]?.n).toBe(4);
    await control!.unsafe("DELETE FROM public.trades; DELETE FROM public.escrows; DELETE FROM public.asset_capacity_holds");
    const signed = await unsignedTradeFixture();
    await control!.unsafe("UPDATE public.trades SET status='timed_out' WHERE id=$1", [signed.trade]);
    await control!.unsafe("UPDATE public.escrows SET claimed_at=NULL WHERE trade_id=$1", [signed.trade]);
    await control!.unsafe("UPDATE public.escrows SET sent_raw='raw' WHERE id=$1", [signed.escrows[0]]);
    expect((await control!.unsafe("SELECT public.admin_release_unsigned_escrow_capacity($1,$2) AS released", [signed.trade, user]))[0]?.released).toBe(false);
    expect((await control!.unsafe("SELECT count(*)::int n FROM public.asset_capacity_holds WHERE owner_id=ANY($1) AND released_at IS NULL", [signed.escrows]))[0]?.n).toBe(4);
  });

  test("QA-0121: an active settlement may claim once, a disputed trade may not", async () => {
    const f = await unsignedTradeFixture();
    await control!.unsafe("UPDATE public.trades SET status='matched' WHERE id=$1", [f.trade]);
    await control!.unsafe("UPDATE public.escrows SET claimed_at=NULL WHERE trade_id=$1", [f.trade]);
    expect((await control!.unsafe("SELECT public.claim_escrow_for_send($1,now()) AS claimed", [f.escrows[0]]))[0]?.claimed).toBe(true);
    expect((await control!.unsafe("SELECT public.claim_escrow_for_send($1,now()) AS claimed", [f.escrows[0]]))[0]?.claimed).toBe(false);
    await control!.unsafe("UPDATE public.trades SET status='disputed' WHERE id=$1", [f.trade]);
    await control!.unsafe("UPDATE public.escrows SET claimed_at=NULL WHERE trade_id=$1", [f.trade]);
    expect((await control!.unsafe("SELECT public.claim_escrow_for_send($1,now()) AS claimed", [f.escrows[0]]))[0]?.claimed).toBe(false);
  });

  test("QA-0121: a fresh sender claim blocked behind cancellation is refused", async () => {
    const f = await unsignedTradeFixture();
    await a!.unsafe("BEGIN");
    await a!.unsafe("SELECT id FROM public.escrows WHERE id=$1 FOR UPDATE", [f.escrows[0]]);
    const cancelling = b!.unsafe("SELECT public.transition_trade_issue_action($1,$2,'timed_out') AS moved", [f.trade, f.token]).execute();
    await blockedByRowLock();
    const claiming = control!.unsafe("SELECT public.claim_escrow_for_send($1,now()) AS claimed", [f.escrows[0]]).execute();
    await a!.unsafe("ROLLBACK");
    expect((await cancelling)[0]?.moved).toBe(true);
    expect((await claiming)[0]?.claimed).toBe(false);
    expect((await control!.unsafe("SELECT count(*)::int n FROM public.escrows WHERE trade_id=$1 AND release_txid IS NOT NULL", [f.trade]))[0]?.n).toBe(0);
  });

  test("QA-0121: a fenced sender cannot recreate capacity after cancellation", async () => {
    const trade=crypto.randomUUID(), token=crypto.randomUUID(), escrows=[crypto.randomUUID(),crypto.randomUUID()], claim=new Date().toISOString();
    await control!.unsafe("INSERT INTO public.trades(id,status,maker_id,taker_id,settle_started_at,issue_action_token,issue_action_until) VALUES($1,'matched',$2,$2,now(),$3,now()+interval '10 minutes')",[trade,user,token]);
    for (const [index,id] of escrows.entries()) await control!.unsafe("INSERT INTO public.escrows(id,trade_id,leg,funded_amount,claimed_at) VALUES($1,$2,$3,0,$4)",[id,trade,index===0?"tsd":"usdc",claim]);
    const session=crypto.randomUUID();
    await control!.unsafe("SELECT public.begin_asset_capacity($1,'BTC.BTC','pocket',$2)",[user,session]);
    const holds=[{phase:"input",asset:"BTC.BTC",source_address:"pocket",amount:"1",observed_balance:"10",session}];
    await control!.unsafe("SELECT public.acquire_escrow_capacity($1,$2,$3,$4)",[user,escrows[0],claim,control!.json(holds)]);
    expect(Number((await control!.unsafe("SELECT count(*)::int n FROM public.asset_capacity_holds WHERE owner_id=$1 AND released_at IS NULL",[escrows[0]]))[0]?.n)).toBe(1);
    await control!.unsafe("UPDATE public.trades SET status='disputed' WHERE id=$1",[trade]);
    expect((await control!.unsafe("SELECT public.transition_trade_issue_action($1,$2,'timed_out') AS moved",[trade,token]))[0]?.moved).toBe(true);
    const staleSession=crypto.randomUUID();
    await control!.unsafe("SELECT public.begin_asset_capacity($1,'BTC.BTC','pocket',$2)",[user,staleSession]);
    await expect(control!.unsafe("SELECT public.acquire_escrow_capacity($1,$2,$3,$4)",[user,escrows[0],claim,control!.json([{...holds[0],session:staleSession}])])).rejects.toThrow("ownership ended");
    expect(Number((await control!.unsafe("SELECT count(*)::int n FROM public.asset_capacity_holds WHERE owner_id=$1 AND released_at IS NULL",[escrows[0]]))[0]?.n)).toBe(0);
  });

  test("QA-0121: funded, unknown-funded or missing-leg rows never release unsigned holds", async () => {
    for (const kind of ["positive", "null", "missing_leg"]) {
      const f = await unsignedTradeFixture();
      if (kind === "positive") await control!.unsafe("UPDATE public.escrows SET funded_amount=1 WHERE id=$1", [f.escrows[0]]);
      if (kind === "null") await control!.unsafe("UPDATE public.escrows SET funded_amount=NULL WHERE id=$1", [f.escrows[0]]);
      if (kind === "missing_leg") await control!.unsafe("DELETE FROM public.escrows WHERE id=$1", [f.escrows[1]]);
      expect((await control!.unsafe("SELECT public.transition_trade_issue_action($1,$2,'timed_out') AS moved", [f.trade, f.token]))[0]?.moved).toBe(false);
      expect((await control!.unsafe("SELECT status FROM public.trades WHERE id=$1", [f.trade]))[0]?.status).toBe("disputed");
      expect((await control!.unsafe("SELECT count(*)::int n FROM public.asset_capacity_holds WHERE owner_id=ANY($1) AND released_at IS NULL", [f.escrows]))[0]?.n).toBe(4);
      await control!.unsafe("DELETE FROM public.trades; DELETE FROM public.escrows; DELETE FROM public.asset_capacity_holds");
    }
  });

  test("BX3: TSD swaps, network swaps and bridges share one $1,000 day under one lock", async () => {
    const u = crypto.randomUUID(), l = crypto.randomUUID();
    const bridgeRow = (usd: number) => ({ user_id:u, link_id:l, provider:"circle", tool:"CCTP v2 Standard", origin_network:"ethereum", destination_network:"base",
      token_in:"0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", token_out:"0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", from_address:`0x${crypto.randomUUID().replaceAll("-","").padEnd(40,"0").slice(0,40)}`,
      amount_in:usd, amount_in_units:String(usd*1e6), expected_out_units:String(usd*1e6), min_out_units:String(usd*1e6), shown_out:usd, amount_usd:usd, terms:{}, terms_hash:"t" });
    await control!.unsafe("ALTER TABLE public.tsd_routes DISABLE TRIGGER tsd_route_approval_guard");
    try {
      await control!.unsafe(`INSERT INTO public.tsd_routes(id,user_id,link_id,approval_origin,stage,direction,coin,coin_asset,amount_in,amount_usd,shown_usdc,shown_out,bridge_fee_bps,txc_address,evm_address,coin_address,created_at,updated_at)
        VALUES(gen_random_uuid(),$1,$2,'legacy','done','sell','USDC','ETH.USDC',400,400,400,400,0,'t','e','e',now(),now())`,[u,l]);
    } finally { await control!.unsafe("ALTER TABLE public.tsd_routes ENABLE TRIGGER tsd_route_approval_guard"); }
    await expect(control!.unsafe("SELECT public.reserve_evm_bridge($1,250,1000)",[control!.json(bridgeRow(250)),])).resolves.toBeDefined();
    // $650 used across engines: a $250 network swap fits only if it still counts the bridge.
    await a!.unsafe("BEGIN");
    await a!.unsafe("SELECT public.reserve_swap_send($1,$2,'thorchain','evm','ETH.USDC','BTC.BTC',250,250,0.003,0.003,'f','d','v',NULL,'m',250,1000)",[u,l]);
    const racing = b!.unsafe("SELECT public.reserve_evm_bridge($1,250,1000)",[b!.json(bridgeRow(200))]).execute();
    await blockedByRowLock();
    await a!.unsafe("COMMIT");
    await expect(racing).rejects.toThrow(/daily limit \(\$900\.00 used/);
    expect((await control!.unsafe("SELECT public.swap_daily_used_usd($1,NULL) AS v",[u]))[0]?.v).toBe("900.00000000");
    await expect(control!.unsafe("SELECT public.reserve_evm_bridge($1,250,1000)",[control!.json(bridgeRow(100))])).resolves.toBeDefined();
    await expect(control!.unsafe("SELECT public.reserve_swap_send($1,$2,'thorchain','evm2','ETH.USDC','BTC.BTC',1,1,1,1,'f2','d','v',NULL,'m',250,1000)",[u,l])).rejects.toThrow(/daily limit/);
  });

  const ss1Row = async (owner: string, ended: string, extra: { approve?: boolean; status?: string } = {}) => {
    const id=crypto.randomUUID();
    await control!.unsafe(`INSERT INTO public.swap_sends(id,user_id,status,pocket,from_asset,from_address,signing_token,signing_until,approve_txid) VALUES($1,$2,$3,'EVM','ETH.USDC','ss1-pocket',gen_random_uuid(),now()-$4::interval,$5)`,[id,owner,extra.status ?? "signing",ended,extra.approve ? "permission-hash" : null]);
    return id;
  };
  const ss1Status = async (id: string) => (await control!.unsafe("SELECT status,error FROM public.swap_sends WHERE id=$1",[id]))[0];

  test("SS1: an abandoned unsigned step fails; permission or evidence stays held as unknown", async () => {
    const member=crypto.randomUUID(), other=crypto.randomUUID();
    const clean=await ss1Row(member,"6 minutes"), permission=await ss1Row(member,"6 minutes",{approve:true}), evidence=await ss1Row(member,"6 minutes");
    const grace=await ss1Row(member,"4 minutes"), live=await ss1Row(member,"-1 minute"), sent=await ss1Row(member,"6 minutes",{status:"sent"}), foreign=await ss1Row(other,"6 minutes");
    await control!.unsafe("INSERT INTO public.swap_payment_evidence(swap_id,step,txid,raw) VALUES($1,'txid','deposit-hash','signed-bytes')",[evidence]);
    expect((await control!.unsafe("SELECT public.close_expired_swap_signers($1) AS n",[member]))[0]?.n).toBe(3);
    expect((await ss1Status(clean))?.status).toBe("failed");
    expect((await ss1Status(clean))?.error).toContain("Nothing left your pocket");
    expect((await ss1Status(permission))?.status).toBe("unknown");
    expect((await ss1Status(evidence))?.status).toBe("unknown");
    for (const id of [grace,live,foreign]) expect((await ss1Status(id))?.status).toBe("signing");
    expect((await ss1Status(sent))?.status).toBe("sent");
    expect((await control!.unsafe("SELECT count(*)::int AS n FROM public.swap_payment_evidence WHERE swap_id=$1",[evidence]))[0]?.n).toBe(1);
    expect((await control!.unsafe("SELECT public.close_expired_swap_signers($1) AS n",[member]))[0]?.n).toBe(0);
  });

  test("SS1: evidence committed while the sweep waits on the row lock keeps the step held", async () => {
    const member=crypto.randomUUID(), id=await ss1Row(member,"6 minutes");
    await a!.unsafe("BEGIN");
    await a!.unsafe("SELECT 1 FROM public.swap_sends WHERE id=$1 FOR UPDATE",[id]);
    await a!.unsafe("INSERT INTO public.swap_payment_evidence(swap_id,step,txid,raw) VALUES($1,'txid','late-hash','signed-bytes')",[id]);
    const sweep=b!.unsafe("SELECT public.close_expired_swap_signers($1) AS n",[member]).execute();
    await blockedByRowLock();
    await a!.unsafe("COMMIT");
    expect((await sweep)[0]?.n).toBe(1);
    expect((await ss1Status(id))?.status).toBe("unknown");
  });

  test("SS1: only the service role may run the sweep", async () => {
    const rows=await control!.unsafe("SELECT has_function_privilege('anon','public.close_expired_swap_signers(uuid)','EXECUTE') AS anon,has_function_privilege('authenticated','public.close_expired_swap_signers(uuid)','EXECUTE') AS member,has_function_privilege('service_role','public.close_expired_swap_signers(uuid)','EXECUTE') AS service");
    expect(rows[0]).toEqual({anon:false,member:false,service:true});
  });
});
