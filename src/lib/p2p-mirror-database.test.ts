import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import postgres from "postgres";

// Disposable local PostgreSQL only. Never the Cloud connection or member rows.
const url = process.env["TP1_LOCAL_TEST_URL"];
if (url && !url.startsWith("postgres://nobody@127.0.0.1:55432/mirror_test")) throw new Error("Mirror tests require the isolated mirror_test database");
const suite = url ? describe : describe.skip;
const control = url ? postgres(url, { max: 1, connection: { application_name: "mirror-control" } }) : null;
const a = url ? postgres(url, { max: 1, connection: { application_name: "mirror-a" } }) : null;
const b = url ? postgres(url, { max: 1, connection: { application_name: "mirror-b" } }) : null;

function sourceFunction(source: string, name: string) {
  let result = "";
  const pattern = new RegExp(`CREATE(?: OR REPLACE)? FUNCTION public\\.${name}\\([\\s\\S]*?AS (\\$[a-zA-Z_]*\\$)[\\s\\S]*?\\1;`, "g");
  for (const match of source.matchAll(pattern)) result = match[0];
  if (!result) throw new Error(`Missing production function ${name}`);
  return result.replace("CREATE FUNCTION", "CREATE OR REPLACE FUNCTION");
}
function productionFunction(name: string) {
  let result = "";
  for (const file of readdirSync("drizzle/migrations").filter((f) => f.endsWith(".sql") && !f.startsWith("0263_")).sort()) {
    const source = readFileSync(`drizzle/migrations/${file}`, "utf8");
    try { result = sourceFunction(source, name); } catch { /* next migration */ }
  }
  if (!result) throw new Error(`Missing production function ${name}`);
  return result;
}

const seller = "22222222-2222-2222-2222-222222222222";
const buyer = "33333333-3333-3333-3333-333333333333";
const link = "44444444-4444-4444-4444-444444444444";
const admin = "11111111-1111-1111-1111-111111111111";
const txc = "Tseller";
const evm = `0x${"12".repeat(20)}`;
const buyerEvm = `0x${"34".repeat(20)}`;

async function blockedByRowLock() {
  for (let i = 0; i < 200; i++) {
    const rows = await control!.unsafe("SELECT 1 FROM pg_stat_activity WHERE application_name='mirror-b' AND wait_event_type='Lock'");
    if (rows.length) return;
  }
  throw new Error("Second mirror connection never reached the trade lock");
}

async function fixture() {
  const trade = crypto.randomUUID(), approval = crypto.randomUUID();
  await control!.unsafe(`INSERT INTO public.p2p_trades(id,seller_id,buyer_id,asset,crypto_amount,reserve_asset,reserve_amount,buyer_address,status,expires_at)
    VALUES($1,$2,$3,'USDC',2000,'TSD',2060,$4,'paid',now()+interval '1 hour')`, [trade, seller, buyer, buyerEvm]);
  const meta = control!.json({ mirror_kind: "usdc_from_tsd", reserve_asset: "TSD", reserve_amount: "2060.00", txc_address: txc, evm_address: evm });
  await control!.unsafe(`INSERT INTO public.send_approvals(id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,status,meta,expires_at,needs_pin,needs_tap,tap_verified_at)
    VALUES($1,$2,$3,'p2p_release',$4,'usdc','USDC',2000,$5,$6,'approved',$7,now()+interval '15 minutes',false,true,now())`, [approval, seller, link, trade, evm, buyerEvm, meta]);
  return { trade, approval };
}

async function capacity(client: NonNullable<typeof control>) {
  await client.unsafe("DELETE FROM public.asset_capacity_sessions WHERE user_id=$1 AND asset='TXC' AND source_address=$2", [seller, txc]);
  const token = crypto.randomUUID();
  expect((await client.unsafe("SELECT public.begin_asset_capacity($1,'TXC',$2,$3) AS ok", [seller, txc, token]))[0]?.ok).toBe(true);
  return [{ phase: "fee_txc", asset: "TXC", source_address: txc, amount: "0.01", observed_balance: "1", session: token }];
}
const reserveArgs = (f: { trade: string; approval: string }, cap: unknown[]) => ({
  trade: f.trade, approval: f.approval, amount: "2020.21", out: 2000, fee: 100, carrier: 0.01, cap: control!.json(cap),
});
const reserveSql = "SELECT public.reserve_p2p_mirror_route($1,$2,$3,$4,$5,$6,$7::jsonb) AS id";

suite("P2P USDC mirror real PostgreSQL rules (isolated installed migration)", () => {
  beforeAll(async () => {
    await control!.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    await control!.unsafe(`DO $roles$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
    END $roles$;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    CREATE TABLE public.profiles(id uuid PRIMARY KEY,closed_at timestamptz,display_name text);
    CREATE TABLE public.user_roles(user_id uuid,role text);
    CREATE TABLE public.pocket_addresses(link_id uuid,user_id uuid,coin text,address text);
    CREATE TABLE public.p2p_offers(id uuid PRIMARY KEY,asset text,side text);
    CREATE TABLE public.p2p_trades(id uuid PRIMARY KEY,seller_id uuid,buyer_id uuid,asset text,crypto_amount numeric,buyer_address text,status text,resolution text,resolved_by uuid,expires_at timestamptz,cancelled_at timestamptz,released_at timestamptz,release_txid text);
    CREATE TABLE public.evm_bridge_transfers(id uuid,user_id uuid,status text,amount_usd numeric,created_at timestamptz);
    INSERT INTO public.profiles(id,display_name) VALUES('${admin}','Admin'),('${seller}','Seller'),('${buyer}','Buyer');
    INSERT INTO public.user_roles(user_id,role) VALUES('${admin}','admin');
    INSERT INTO public.pocket_addresses(link_id,user_id,coin,address) VALUES('${link}','${seller}','EVM','${evm}'),('${link}','${seller}','TXC','${txc}');`);
    await control!.unsafe(readFileSync("scripts/tsd-race-schema.sql", "utf8"));
    await control!.unsafe(`CREATE UNIQUE INDEX send_approvals_one_live ON public.send_approvals(purpose,ref_id,leg) WHERE status IN ('pending','approved');
      INSERT INTO public.hme_links(id,user_id,status) VALUES('${link}','${seller}','active');`);
    await control!.unsafe("ALTER TABLE public.tsd_routes ALTER COLUMN id SET DEFAULT gen_random_uuid(), ADD COLUMN input_final_at timestamptz, ADD COLUMN usdc_final_at timestamptz, ADD COLUMN child_final_at timestamptz, ADD COLUMN fee_eth_hold numeric DEFAULT 0, ADD COLUMN fee_txc_hold numeric DEFAULT 0, ADD COLUMN fee_hold_initialized_at timestamptz");
    for (const name of ["tsd_approval_terms", "tsd_approval_matches", "tsd_revision_terms", "tsd_revision_matches", "tsd_initial_consent", "tsd_payment_consent", "tsd_route_authorized", "tsd_route_payment_allowed", "tsd_route_approval_guard", "authorize_tsd_route"]) {
      await control!.unsafe(productionFunction(name));
    }
    await control!.unsafe("CREATE TRIGGER tsd_route_approval_guard BEFORE INSERT OR UPDATE ON public.tsd_routes FOR EACH ROW EXECUTE FUNCTION public.tsd_route_approval_guard()");
    await control!.unsafe(`CREATE TABLE public.pocket_withdrawals(id uuid PRIMARY KEY,user_id uuid,status text,txid text,confirmations integer);
      CREATE TABLE public.relay_swaps(id uuid PRIMARY KEY,user_id uuid,status text,deposit_txid text);`);
    await control!.unsafe(readFileSync("drizzle/migrations/0209_asset_capacity_reservations.sql", "utf8"));
    await control!.unsafe(readFileSync("drizzle/migrations/0210_asset_capacity_reservation_rpcs.sql", "utf8"));
    await control!.unsafe(readFileSync("drizzle/migrations/0234_capacity_owner_kind_allows_digits.sql", "utf8"));
    for (const file of ["0235_p2p_emergency_release.sql", "0236_p2p_forced_release_source_index.sql", "0237_p2p_emergency_release_leg_match.sql", "0238_p2p_emergency_code_single_use.sql", "0239_p2p_release_trade_wide_claims.sql", "0240_p2p_claim_exact_pocket_terms.sql", "0241_p2p_emergency_retry_admin_id_cast.sql", "0247_p2p_btc_real_bitcoin.sql"]) {
      await control!.unsafe(readFileSync(`drizzle/migrations/${file}`, "utf8"));
    }
    await control!.unsafe(readFileSync("drizzle/migrations/0263_p2p_usdc_mirror_foundation.sql", "utf8"));
    await control!.unsafe(readFileSync("drizzle/migrations/0264_p2p_mirror_terms_guard_syntax.sql", "utf8"));
    await control!.unsafe(readFileSync("drizzle/migrations/0265_p2p_mirror_approval_field_precedence.sql", "utf8"));
    await control!.unsafe(readFileSync("drizzle/migrations/0266_p2p_mirror_reserve_validation_syntax.sql", "utf8"));
    await control!.unsafe(readFileSync("drizzle/migrations/0267_p2p_mirror_helper_permissions.sql", "utf8"));
    await control!.unsafe(readFileSync("drizzle/migrations/0268_p2p_mirror_full_approval_binding.sql", "utf8"));
    // Audit MR1 + MR4. MIRROR_RETRY_SQL lets the draft be checked here before it is applied anywhere.
    const retryFile = process.env["MIRROR_RETRY_SQL"]
      ?? `drizzle/migrations/${readdirSync("drizzle/migrations").find((f) => f.endsWith("_p2p_mirror_supervised_retry.sql"))}`;
    await control!.unsafe(readFileSync(retryFile, "utf8"));
    // Audit MR5. MIRROR_CAP_SQL lets the draft be checked here before it is applied anywhere.
    const capFile = process.env["MIRROR_CAP_SQL"]
      ?? `drizzle/migrations/${readdirSync("drizzle/migrations").find((f) => f.endsWith("_p2p_mirror_retry_refund_cap.sql"))}`;
    await control!.unsafe(readFileSync(capFile, "utf8"));
  });
  afterAll(async () => { await Promise.all([control?.end(), a?.end(), b?.end()]); });

  test("a Pro-sized mirror above both old limits creates one route without consuming the ordinary daily allowance", async () => {
    const f = await fixture();
    expect((await control!.unsafe("SELECT * FROM public.claim_p2p_release($1)", [f.approval]))[0]?.status).toBe("used");
    const cap = await capacity(control!);
    const args = reserveArgs(f, cap);
    const first = (await control!.unsafe(reserveSql, [args.trade, args.approval, args.amount, args.out, args.fee, args.carrier, args.cap]))[0]!.id;
    const second = (await control!.unsafe(reserveSql, [args.trade, args.approval, args.amount, args.out, args.fee, args.carrier, args.cap]))[0]!.id;
    expect(second).toBe(first);
    const route = (await control!.unsafe("SELECT * FROM public.tsd_routes WHERE id=$1", [first]))[0]!;
    expect(route).toMatchObject({ approval_origin: "p2p_mirror", parent_id: f.trade, amount_usd: "2020.21" });
    expect((await control!.unsafe("SELECT public.swap_daily_used_usd($1,NULL) AS used", [seller]))[0]!.used).toBe("0");
    expect((await control!.unsafe("SELECT public.authorize_tsd_route($1,$2) AS ok", [first, seller]))[0]!.ok).toBe(true);
    await expect(control!.unsafe(reserveSql, [args.trade, args.approval, "2021", args.out, args.fee, args.carrier, args.cap])).rejects.toThrow(/different immutable terms/);
  });

  test("two simultaneous starts serialize on the trade and leave exactly one conversion", async () => {
    const f = await fixture();
    await control!.unsafe("SELECT public.claim_p2p_release($1)", [f.approval]);
    const args = reserveArgs(f, await capacity(a!));
    await a!.unsafe("BEGIN");
    await a!.unsafe("SELECT id FROM public.p2p_trades WHERE id=$1 FOR UPDATE", [f.trade]);
    const other = b!.unsafe(reserveSql, [args.trade, args.approval, args.amount, args.out, args.fee, args.carrier, args.cap]).execute();
    await blockedByRowLock();
    const first = (await a!.unsafe(reserveSql, [args.trade, args.approval, args.amount, args.out, args.fee, args.carrier, args.cap]))[0]!.id;
    await a!.unsafe("COMMIT");
    expect((await other)[0]!.id).toBe(first);
    expect((await control!.unsafe("SELECT count(*)::int AS n FROM public.tsd_routes WHERE parent_id=$1", [f.trade]))[0]!.n).toBe(1);
  });

  test("write-once buyer evidence adopts identical bytes and rejects any replacement", async () => {
    const f = await fixture();
    await control!.unsafe("SELECT public.claim_p2p_release($1)", [f.approval]);
    const args = reserveArgs(f, await capacity(control!));
    const route = (await control!.unsafe(reserveSql, [args.trade, args.approval, args.amount, args.out, args.fee, args.carrier, args.cap]))[0]!.id;
    await control!.unsafe("SELECT public.authorize_tsd_route($1,$2)", [route, seller]);
    const txid = `0x${"ab".repeat(32)}`, raw = "0xdeadbeef";
    const first = await control!.unsafe("SELECT * FROM public.record_p2p_mirror_payment($1,$2,$3,'ethereum',7)", [route, txid, raw]);
    const again = await control!.unsafe("SELECT * FROM public.record_p2p_mirror_payment($1,$2,$3,'ethereum',7)", [route, txid, raw]);
    expect(again[0]!.id).toBe(first[0]!.id);
    await expect(control!.unsafe("SELECT public.record_p2p_mirror_payment($1,$2,'0xbead','ethereum',7)", [route, txid])).rejects.toThrow(/Different mirrored payment evidence/);
  });

  test("an approval belonging to anyone but the seller cannot start the conversion", async () => {
    const f = await fixture();
    await control!.unsafe("UPDATE public.send_approvals SET user_id=$1 WHERE id=$2", [buyer, f.approval]);
    const rows = await control!.unsafe("SELECT public.p2p_mirror_approval_matches(t,a) AS matches FROM public.p2p_trades t JOIN public.send_approvals a ON a.id=$1 WHERE t.id=$2", [f.approval, f.trade]);
    expect(rows[0]!.matches).toBe(false);
    await expect(control!.unsafe("SELECT public.claim_p2p_release($1)", [f.approval])).rejects.toThrow(/release terms|maximum TSD spend/);
  });

  test("after a stalled claim, cancellation, emergency direct delivery and browser execution stay closed", async () => {
    const f = await fixture();
    await control!.unsafe("SELECT public.claim_p2p_release($1)", [f.approval]);
    await control!.unsafe("UPDATE public.send_approvals SET error='bridge still waiting' WHERE id=$1", [f.approval]);
    await control!.unsafe("UPDATE public.p2p_trades SET status='disputed' WHERE id=$1", [f.trade]);
    const second = crypto.randomUUID();
    await control!.unsafe(`INSERT INTO public.send_approvals(id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,status,meta,expires_at)
      SELECT $1,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,'pending',meta,now()+interval '15 minutes' FROM public.send_approvals WHERE id=$2`, [second, f.approval]);
    await expect(control!.unsafe("SELECT public.guard_p2p_release_request($1)", [second])).rejects.toThrow(/no replacement approval/);
    await expect(control!.unsafe("SELECT public.cancel_p2p_trade($1,$2,'refund_by_arbitration')", [f.trade, admin])).rejects.toThrow(/buyer waits for USDC/);
    await expect(control!.unsafe("SELECT public.force_p2p_release($1,$2,now(),$3,$4,'usdc',$5)", [f.trade, admin, f.approval, link, evm])).rejects.toThrow(/original USDC conversion/);
    await control!.unsafe("SET ROLE authenticated");
    await expect(control!.unsafe(reserveSql, [f.trade, f.approval, "2020.21", 2000, 100, 0.01, "[]"])).rejects.toThrow(/permission denied/);
    await expect(control!.unsafe("SELECT public.record_p2p_mirror_payment($1,$2,'0xdead','ethereum',0)", [crypto.randomUUID(), `0x${"ab".repeat(32)}`])).rejects.toThrow(/permission denied/);
    await expect(control!.unsafe("SELECT public.p2p_mirror_terms_guard()")).rejects.toThrow(/permission denied/);
    await control!.unsafe("RESET ROLE");
  });

  /** A conversion whose TSD left the pocket and which TSD Bridge then refunded. */
  async function refundedConversion() {
    const f = await fixture();
    await control!.unsafe("SELECT public.claim_p2p_release($1)", [f.approval]);
    const args = reserveArgs(f, await capacity(control!));
    const route = (await control!.unsafe(reserveSql, [args.trade, args.approval, args.amount, args.out, args.fee, args.carrier, args.cap]))[0]!.id as string;
    await control!.unsafe("SELECT public.authorize_tsd_route($1,$2)", [route, seller]);
    const refund = "cd".repeat(32);
    await control!.unsafe("UPDATE public.tsd_routes SET stage='bridging', tsd_txid=$2, bridge_out_txid=$3 WHERE id=$1", [route, "ef".repeat(32), refund]);
    return { ...f, route, refund };
  }
  const retrySql = "SELECT public.retry_p2p_mirror_route($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) AS id";
  const retryArgs = async (c: { trade: string; approval: string; refund: string }, who = admin, refund = c.refund, refundAmount = "2020.21", amountIn = "2020.21") =>
    [c.trade, c.approval, who, refund, refundAmount, amountIn, 2000, 100, 0.01, control!.json(await capacity(control!))];

  test("MR4: the reserved asset and amount of an open mirrored sale can never change", async () => {
    const f = await fixture();
    await expect(control!.unsafe("UPDATE public.p2p_trades SET reserve_amount=1 WHERE id=$1", [f.trade])).rejects.toThrow(/reservation terms are immutable/);
    await expect(control!.unsafe("UPDATE public.p2p_trades SET reserve_asset=NULL, reserve_amount=NULL WHERE id=$1", [f.trade])).rejects.toThrow(/reservation terms are immutable/);
    const plain = crypto.randomUUID();
    await control!.unsafe(`INSERT INTO public.p2p_trades(id,seller_id,buyer_id,asset,crypto_amount,buyer_address,status,expires_at)
      VALUES($1,$2,$3,'USDC',50,$4,'open',now()+interval '1 hour')`, [plain, seller, buyer, buyerEvm]);
    await expect(control!.unsafe("UPDATE public.p2p_trades SET reserve_asset='TSD', reserve_amount=51.5 WHERE id=$1", [plain])).rejects.toThrow(/reservation terms are immutable/);
    await control!.unsafe("UPDATE public.p2p_trades SET status='paid' WHERE id=$1", [f.trade]);
  });

  test("MR1: only an admin, and only against the recorded bridge refund, can start one fresh conversion", async () => {
    const c = await refundedConversion();
    await expect(control!.unsafe(retrySql, await retryArgs(c, seller))).rejects.toThrow(/Only a Seeds admin/);
    await expect(control!.unsafe(retrySql, await retryArgs(c, admin, "ab".repeat(32)))).rejects.toThrow(/not a recorded bridge refund/);
    await expect(control!.unsafe("UPDATE public.p2p_trades SET conversion_route_id=$2 WHERE id=$1", [c.trade, crypto.randomUUID()])).rejects.toThrow(/terms are immutable/);
    const fresh = (await control!.unsafe(retrySql, await retryArgs(c)))[0]!.id as string;
    expect(fresh).not.toBe(c.route);
    expect((await control!.unsafe("SELECT stage FROM public.tsd_routes WHERE id=$1", [c.route]))[0]!.stage).toBe("refunded");
    expect((await control!.unsafe("SELECT conversion_route_id AS id FROM public.p2p_trades WHERE id=$1", [c.trade]))[0]!.id).toBe(fresh);
    expect((await control!.unsafe("SELECT admin_id, refund_txid FROM public.p2p_mirror_retries WHERE old_route_id=$1 AND new_route_id=$2", [c.route, fresh]))[0]).toMatchObject({ admin_id: admin, refund_txid: c.refund });
    expect((await control!.unsafe("SELECT refund_amount, shortfall FROM public.p2p_mirror_retries WHERE new_route_id=$1", [fresh]))[0]).toMatchObject({ refund_amount: "2020.21", shortfall: "0.00" });
    // The fresh conversion runs under the same used approval; the refunded one can never pay again.
    expect((await control!.unsafe("SELECT public.authorize_tsd_route($1,$2) AS ok", [fresh, seller]))[0]!.ok).toBe(true);
    await expect(control!.unsafe("UPDATE public.tsd_routes SET usdc_txid=$2 WHERE id=$1", [c.route, `0x${"11".repeat(32)}`])).rejects.toThrow(/no matching consumed owner approval/);
    // The fresh one has not been refunded, so it cannot be replaced; the old link cannot come back.
    await expect(control!.unsafe(retrySql, await retryArgs(c))).rejects.toThrow(/not a recorded bridge refund/);
    await expect(control!.unsafe("UPDATE public.p2p_trades SET conversion_route_id=$2 WHERE id=$1", [c.trade, c.route])).rejects.toThrow(/terms are immutable/);
    expect((await control!.unsafe("SELECT count(*)::int AS n FROM public.tsd_routes WHERE parent_id=$1 AND stage<>'refunded'", [c.trade]))[0]!.n).toBe(1);
  });

  test("MR1: no restart once a buyer payment is recorded, and the retry record is closed to every role", async () => {
    const c = await refundedConversion();
    await control!.unsafe("SELECT public.record_p2p_mirror_payment($1,$2,'0xdeadbeef','ethereum',3)", [c.route, `0x${"77".repeat(32)}`]);
    await expect(control!.unsafe(retrySql, await retryArgs(c))).rejects.toThrow(/buyer payment is already recorded/);
    for (const role of ["authenticated", "service_role"]) {
      await control!.unsafe(`SET ROLE ${role}`);
      await expect(control!.unsafe("INSERT INTO public.p2p_mirror_retries(trade_id,old_route_id,new_route_id,admin_id,refund_txid) VALUES($1,$2,$3,$4,$5)", [c.trade, c.route, crypto.randomUUID(), admin, c.refund])).rejects.toThrow(/permission denied/);
      await control!.unsafe("RESET ROLE");
    }
    await control!.unsafe("SET ROLE authenticated");
    await expect(control!.unsafe(retrySql, [c.trade, c.approval, admin, c.refund, "2020.21", "2020.21", 2000, 100, 0.01, "[]"])).rejects.toThrow(/permission denied/);
    await control!.unsafe("RESET ROLE");
  });

  test("MR5: what the bridge kept from a refund comes off the approved maximum, across every restart", async () => {
    // Approved maximum 2060; the first conversion sent 2020.21.
    const c = await refundedConversion();
    // Bridge kept 50: 2060 - 50 = 2010 is left, so sending 2020.21 again is refused and nothing changes.
    await expect(control!.unsafe(retrySql, await retryArgs(c, admin, c.refund, "1970.21"))).rejects.toThrow(/over the approved TSD maximum/);
    await expect(control!.unsafe(retrySql, await retryArgs(c, admin, c.refund, "0"))).rejects.toThrow(/Invalid mirrored conversion terms/);
    expect((await control!.unsafe("SELECT stage FROM public.tsd_routes WHERE id=$1", [c.route]))[0]!.stage).toBe("bridging");
    // Bridge kept 30: 2030 is left, so 2020.21 is allowed and the 30 is recorded.
    const second = (await control!.unsafe(retrySql, await retryArgs(c, admin, c.refund, "1990.21")))[0]!.id as string;
    expect((await control!.unsafe("SELECT refund_amount, shortfall FROM public.p2p_mirror_retries WHERE new_route_id=$1", [second]))[0]).toMatchObject({ refund_amount: "1990.21", shortfall: "30.00" });
    // The second conversion is refunded 15 short as well: 2060 - 30 - 15 = 2015 is left, below 2020.21.
    const refund2 = "9a".repeat(32);
    await control!.unsafe("SELECT public.authorize_tsd_route($1,$2)", [second, seller]);
    await control!.unsafe("UPDATE public.tsd_routes SET stage='bridging', tsd_txid=$2, bridge_out_txid=$3 WHERE id=$1", [second, "8b".repeat(32), refund2]);
    await expect(control!.unsafe(retrySql, await retryArgs(c, admin, refund2, "2005.21"))).rejects.toThrow(/over the approved TSD maximum/);
    // A smaller fresh amount that fits the lowered ceiling still passes this rule.
    const third = (await control!.unsafe(retrySql, await retryArgs(c, admin, refund2, "2005.21", "2015")))[0]!.id as string;
    expect((await control!.unsafe("SELECT sum(shortfall)::text AS s FROM public.p2p_mirror_retries WHERE trade_id=$1", [c.trade]))[0]!.s).toBe("45.00");
    expect((await control!.unsafe("SELECT amount_in::text AS a FROM public.tsd_routes WHERE id=$1", [third]))[0]!.a).toBe("2015");
  });
});
