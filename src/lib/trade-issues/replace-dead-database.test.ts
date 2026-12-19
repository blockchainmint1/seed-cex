import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import postgres from "postgres";
import { btcSignedEvidence } from "@/lib/btc/payment.server";

// Audit SI1 follow-up. Runs only against the disposable local database (never member records).
const url = process.env["TP1_LOCAL_TEST_URL"];
const suite = url ? describe : describe.skip;
const db = url ? postgres(url, { max: 1, onnotice: () => undefined }) : undefined;
const other = url ? postgres(url, { max: 1, onnotice: () => undefined }) : undefined;

const ADMIN = "11111111-1111-4111-8111-111111111111", MAKER = "22222222-2222-4222-8222-222222222222", TAKER = "33333333-3333-4333-8333-333333333333", PLAIN = "44444444-4444-4444-8444-444444444444";
const TOKEN = "55555555-5555-4555-8555-555555555555", CONFLICT = "f".repeat(64);
const migration = (suffix: string) => `drizzle/migrations/${readdirSync("drizzle/migrations").find((f) => f.endsWith(suffix))}`;
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${(++n).toString(16).padStart(12, "0")}`;
/** A plain one-input transaction; `tag` makes each payment different. */
const rawTx = (prev: string, tag: number) => "01000000" + "01" + prev + "00000000" + "00" + "ffffffff" + "01" + tag.toString(16).padStart(8, "0") + "00000000" + "00" + "00000000";

/** A held trade whose first side is confirmed and whose second side holds a signed TXC payment. */
async function heldTrade(opts: { dead?: boolean; maker?: string; leg?: string; amount?: string } = {}) {
  const trade = uuid(), paid = uuid(), owed = uuid();
  const coin = (++n).toString(16).padStart(64, "0"), raw = rawTx(coin, n), txid = btcSignedEvidence(raw).txid;
  await db!.unsafe(`INSERT INTO public.trades(id,status,maker_id,taker_id,amount,price,settle_started_at,issue_action_token,issue_action_until) VALUES($1,'disputed',$2,$3,$5,1,now(),$4,now()+interval '5 minutes')`, [trade, opts.maker ?? MAKER, TAKER, TOKEN, opts.amount ?? '20']);
  await db!.unsafe(`INSERT INTO public.escrows(id,trade_id,leg,status,release_txid,confirmed_at,funded_amount) VALUES($1,$2,'usdc','released','0xabc',now(),20)`, [paid, trade]);
  await db!.unsafe(`INSERT INTO public.escrows(id,trade_id,leg,status,release_txid,sent_raw,sent_network,sent_at,sent_from,claimed_at,funded_amount,expected_amount) VALUES($1,$2,$5::public.escrow_leg,'released',$3,$4,$6,now(),'Tfrom',now(),0,$7)`, [owed, trade, txid, raw, opts.leg ?? 'tsd', opts.leg === 'isk' ? 'isk' : 'txc', opts.amount ?? '20']);
  await db!.unsafe(`INSERT INTO public.send_approvals(id,purpose,ref_id,leg,status,txid) VALUES($1,'trade_leg',$2,$4,'used',$3)`, [uuid(), trade, txid, opts.leg ?? 'tsd']);
  await db!.unsafe("SELECT public.record_utxo_signed_inputs($1,$2,$3)", [opts.leg === "isk" ? "isk" : "txc", txid, raw]);
  if (opts.dead !== false) {
    const reversed = Buffer.from(coin, "hex").reverse().toString("hex");
    await db!.unsafe("SELECT public.settle_utxo_signed_tx($1,$2,'dead',$3,0)", [opts.leg === "isk" ? "isk" : "txc", txid, reversed]);
  }
  return { trade, owed, paid, txid, raw };
}
const replace = (c: NonNullable<typeof db>, t: { trade: string; owed: string }, admin = ADMIN, token = TOKEN, conflict = CONFLICT, escrow = t.owed) =>
  c.unsafe("SELECT public.replace_dead_trade_payment($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5) AS o", [t.trade, token, escrow, admin, conflict]);

suite("replace a dead trade payment on real PostgreSQL (installed migration)", () => {
  beforeAll(async () => {
    await db!.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    await db!.unsafe(`DO $roles$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
    END $roles$; GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;`);
    await db!.unsafe(readFileSync(migration("_utxo_signed_input_fence.sql"), "utf8"));
    // Only the columns the rule reads or writes, with the live column types where they matter.
    await db!.unsafe(`CREATE TYPE public.trade_status AS ENUM('matched','both_funded','disputed','settled');
      CREATE TYPE public.escrow_status AS ENUM('awaiting_funding','released');
      CREATE TYPE public.escrow_leg AS ENUM('tsd','txc','isk','usdc');
      CREATE TABLE public.profiles(id uuid PRIMARY KEY, closed_at timestamptz);
      CREATE TABLE public.user_roles(user_id uuid NOT NULL, role text NOT NULL);
      CREATE TABLE public.trades(id uuid PRIMARY KEY, status public.trade_status NOT NULL, maker_id uuid, taker_id uuid, amount numeric NOT NULL, price numeric NOT NULL, settle_started_at timestamptz, issue_action_token uuid, issue_action_until timestamptz);
      CREATE TABLE public.escrows(id uuid PRIMARY KEY, trade_id uuid NOT NULL, leg public.escrow_leg NOT NULL, status public.escrow_status NOT NULL DEFAULT 'awaiting_funding', expected_amount numeric, funded_amount numeric NOT NULL DEFAULT 0, confirmations integer NOT NULL DEFAULT 0,
        release_txid text, sent_raw text, sent_at timestamptz, sent_network text, sent_from text, sent_nonce bigint, rebroadcast_at timestamptz, claimed_at timestamptz, confirmed_at timestamptz);
      CREATE TABLE public.send_approvals(id uuid PRIMARY KEY, purpose text NOT NULL, ref_id uuid NOT NULL, leg text NOT NULL, status text NOT NULL, txid text, error text);
      CREATE TABLE public.trade_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), trade_id uuid NOT NULL, actor_id uuid, event text NOT NULL, detail jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now());
      INSERT INTO public.profiles(id) VALUES('${ADMIN}'),('${MAKER}'),('${TAKER}'),('${PLAIN}');
      INSERT INTO public.user_roles(user_id,role) VALUES('${ADMIN}','admin'),('${MAKER}','admin');`);
    // REPLACE_DEAD_SQL lets the draft be checked here before it is applied anywhere.
    await db!.unsafe(readFileSync(process.env["REPLACE_DEAD_SQL"] ?? migration("_replace_dead_trade_payment.sql"), "utf8"));
    // Use the installed shared floor definition, not a duplicate test-only number.
    const closeSql = readFileSync(migration("_close_unpayable_trade.sql"), "utf8");
    await db!.unsafe(closeSql.slice(closeSql.indexOf("CREATE FUNCTION public.trade_dust_floor_units"), closeSql.indexOf("CREATE TABLE public.trade_unpayable_closures")));
    await db!.unsafe(readFileSync(migration("_replacement_native_floor_uc1.sql"), "utf8"));
  });
  afterAll(async () => { await Promise.all([db?.end(), other?.end()]); });

  test("a fence-proved dead payment is archived once and the side becomes payable again", async () => {
    const t = await heldTrade();
    expect((await replace(db!, t))[0]!.o).toBe("replaced");
    const [e] = await db!.unsafe("SELECT release_txid,sent_raw,sent_network,claimed_at,status::text AS status,funded_amount::text AS funded FROM public.escrows WHERE id=$1", [t.owed]);
    expect(e).toEqual({ release_txid: null, sent_raw: null, sent_network: null, claimed_at: null, status: "awaiting_funding", funded: "0" });
    const [r] = await db!.unsafe("SELECT old_txid,old_raw,conflict_txid,admin_id,leg,chain,dead_reason FROM public.trade_payment_replacements WHERE escrow_id=$1", [t.owed]);
    expect(r).toMatchObject({ old_txid: t.txid, old_raw: t.raw, conflict_txid: CONFLICT, admin_id: ADMIN, leg: "tsd", chain: "txc" });
    expect(r!.dead_reason).toMatch(/^conflict:/);
    expect((await db!.unsafe("SELECT event FROM public.trade_events WHERE trade_id=$1", [t.trade])).map((x) => x.event)).toEqual(["dead_payment_replaced"]);
    // The used approval keeps its dead reference; the paid side and the trade are untouched.
    expect((await db!.unsafe("SELECT status,txid FROM public.send_approvals WHERE ref_id=$1", [t.trade]))[0]).toEqual({ status: "used", txid: t.txid });
    expect((await db!.unsafe("SELECT status::text AS s FROM public.trades WHERE id=$1", [t.trade]))[0]!.s).toBe("disputed");
    expect((await db!.unsafe("SELECT release_txid FROM public.escrows WHERE id=$1", [t.paid]))[0]!.release_txid).toBe("0xabc");
    // One replacement per side, ever — even after a new payment is saved on it.
    await db!.unsafe("UPDATE public.escrows SET release_txid=$2,sent_raw=$3,sent_network='txc' WHERE id=$1", [t.owed, t.txid, t.raw]);
    await expect(replace(db!, t)).rejects.toThrow(/already replaced once/);
  });

  test("UC1: native TXC and ISK debts below the floor cannot lose their saved evidence", async () => {
    for (const leg of ["txc", "isk"]) {
      for (const amount of ["0.00005452", "0.00005459"]) {
        const t = await heldTrade({ leg, amount });
        await expect(replace(db!, t)).rejects.toThrow(/Use Close unpayable trade/);
        expect((await db!.unsafe("SELECT release_txid,sent_raw,sent_network FROM public.escrows WHERE id=$1", [t.owed]))[0]).toEqual({ release_txid: t.txid, sent_raw: t.raw, sent_network: leg });
        expect((await db!.unsafe("SELECT count(*)::int AS n FROM public.trade_payment_replacements WHERE escrow_id=$1", [t.owed]))[0]!.n).toBe(0);
        expect((await db!.unsafe("SELECT count(*)::int AS n FROM public.trade_events WHERE trade_id=$1", [t.trade]))[0]!.n).toBe(0);
      }
      for (const amount of ["0.0000546", "0.00005461", "19.313"]) {
        expect((await replace(db!, await heldTrade({ leg, amount })))[0]!.o).toBe("replaced");
      }
    }
  });

  test("UC1: a tiny TSD debt on TXC is not a native dust amount", async () => {
    expect((await replace(db!, await heldTrade({ leg: "tsd", amount: "0.00000327" })))[0]!.o).toBe("replaced");
  });

  test("UC1: native debt must be recorded and agree with immutable trade terms", async () => {
    const t = await heldTrade({ leg: "txc", amount: "19.313" });
    await db!.unsafe("UPDATE public.escrows SET expected_amount=NULL WHERE id=$1", [t.owed]);
    await expect(replace(db!, t)).rejects.toThrow(/not recorded/);
    await db!.unsafe("UPDATE public.escrows SET expected_amount=1 WHERE id=$1", [t.owed]);
    await expect(replace(db!, t)).rejects.toThrow(/does not match the trade/);
    // The quote side is amount × price rather than amount itself.
    await db!.unsafe("UPDATE public.trades SET amount=10,price=1.9313 WHERE id=$1", [t.trade]);
    await db!.unsafe("UPDATE public.escrows SET expected_amount=19.313 WHERE id=$1", [t.owed]);
    expect((await replace(db!, t))[0]!.o).toBe("replaced");
  });

  test("a payment that is not proved dead by a conflict is refused", async () => {
    const waiting = await heldTrade({ dead: false });
    await expect(replace(db!, waiting)).rejects.toThrow(/not proved dead/);
    await db!.unsafe("SELECT public.settle_utxo_signed_tx('txc',$1,'confirmed')", [waiting.txid]);
    await expect(replace(db!, waiting)).rejects.toThrow(/not proved dead/);
    const unknown = await heldTrade();
    await db!.unsafe("UPDATE public.escrows SET release_txid=$2 WHERE id=$1", [unknown.owed, "e".repeat(64)]);
    await db!.unsafe("UPDATE public.send_approvals SET txid=$2 WHERE ref_id=$1", [unknown.trade, "e".repeat(64)]);
    await expect(replace(db!, unknown)).rejects.toThrow(/not in the signed-coin record/);
  });

  test("who may do it: a non-party admin holding the trade's live team token", async () => {
    const t = await heldTrade();
    await expect(replace(db!, t, PLAIN)).rejects.toThrow(/Only an admin/);
    await expect(replace(db!, t, ADMIN, uuid())).rejects.toThrow(/Another team action/);
    const own = await heldTrade({ maker: MAKER });
    await expect(replace(db!, own, MAKER)).rejects.toThrow(/own trade/);
    await db!.unsafe("UPDATE public.trades SET issue_action_until=now()-interval '1 second' WHERE id=$1", [t.trade]);
    await expect(replace(db!, t)).rejects.toThrow(/Another team action/);
    await db!.unsafe("UPDATE public.trades SET issue_action_until=now()+interval '5 minutes', status='both_funded' WHERE id=$1", [t.trade]);
    await expect(replace(db!, t)).rejects.toThrow(/Only a held trade/);
  });

  test("the side must be the unconfirmed one, with the other side confirmed and no other payment", async () => {
    const t = await heldTrade();
    await expect(replace(db!, t, ADMIN, TOKEN, CONFLICT, t.paid)).rejects.toThrow(/no unconfirmed TXC or ISK payment/);
    await expect(replace(db!, t, ADMIN, TOKEN, t.txid)).rejects.toThrow(/dead payment itself/);
    await expect(replace(db!, t, ADMIN, TOKEN, "xyz")).rejects.toThrow(/Invalid replacement request/);
    const live = uuid();
    await db!.unsafe("INSERT INTO public.send_approvals(id,purpose,ref_id,leg,status) VALUES($1,'trade_leg',$2,'tsd','approved')", [live, t.trade]);
    await expect(replace(db!, t)).rejects.toThrow(/Another approval or payment/);
    await db!.unsafe("UPDATE public.send_approvals SET status='used', txid=$2 WHERE id=$1", [live, "9".repeat(64)]);
    await expect(replace(db!, t)).rejects.toThrow(/Another approval or payment/);
    await db!.unsafe("DELETE FROM public.send_approvals WHERE id=$1", [live]);
    await db!.unsafe("UPDATE public.escrows SET confirmed_at=NULL WHERE id=$1", [t.paid]);
    await expect(replace(db!, t)).rejects.toThrow(/other side must be paid and confirmed/);
  });

  test("two admins at once: exactly one replacement is recorded", async () => {
    const t = await heldTrade();
    const results = await Promise.allSettled([replace(db!, t), replace(other!, t)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await db!.unsafe("SELECT count(*)::int AS n FROM public.trade_payment_replacements WHERE escrow_id=$1", [t.owed]))[0]!.n).toBe(1);
  });

  test("the record is permanent and only the server role can run the rule", async () => {
    await expect(db!.unsafe("UPDATE public.trade_payment_replacements SET conflict_txid=conflict_txid")).rejects.toThrow(/permanent/);
    await expect(db!.unsafe("DELETE FROM public.trade_payment_replacements")).rejects.toThrow(/permanent/);
    await expect(db!.unsafe("TRUNCATE public.trade_payment_replacements")).rejects.toThrow(/permanent/);
    const grants = await db!.unsafe(`SELECT r.rolname, has_function_privilege(r.rolname,'public.replace_dead_trade_payment(uuid,uuid,uuid,uuid,text)','EXECUTE') AS run,
      has_table_privilege(r.rolname,'public.trade_payment_replacements','SELECT') AS read, has_table_privilege(r.rolname,'public.trade_payment_replacements','INSERT') AS write
      FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role') ORDER BY 1`);
    expect(grants.map((g) => ({ ...g }))).toEqual([
      { rolname: "anon", run: false, read: false, write: false },
      { rolname: "authenticated", run: false, read: false, write: false },
      { rolname: "service_role", run: true, read: true, write: false },
    ]);
  });
});
