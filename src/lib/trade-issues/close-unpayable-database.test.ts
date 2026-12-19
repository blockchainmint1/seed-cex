import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import postgres from "postgres";
import { btcSignedEvidence } from "@/lib/btc/payment.server";

// Audit DN1 follow-up (report 16). Runs only against the disposable local database (never member records).
const url = process.env["TP1_LOCAL_TEST_URL"];
const suite = url ? describe : describe.skip;
const db = url ? postgres(url, { max: 1, onnotice: () => undefined }) : undefined;
const other = url ? postgres(url, { max: 1, onnotice: () => undefined }) : undefined;

const ADMIN = "11111111-1111-4111-8111-111111111111", MAKER = "22222222-2222-4222-8222-222222222222", TAKER = "33333333-3333-4333-8333-333333333333", PLAIN = "44444444-4444-4444-8444-444444444444";
const TOKEN = "55555555-5555-4555-8555-555555555555", CONFLICT = "f".repeat(64), APPROVAL = "Bobby, Dec 19 2026: Yes, close it";
const migration = (suffix: string) => `drizzle/migrations/${readdirSync("drizzle/migrations").find((f) => f.endsWith(suffix))}`;
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${(++n).toString(16).padStart(12, "0")}`;
const rawTx = (prev: string, tag: number) => "01000000" + "01" + prev + "00000000" + "00" + "ffffffff" + "01" + tag.toString(16).padStart(8, "0") + "00000000" + "00" + "00000000";

/** A held TSD_TXC trade like 406b9c91: TSD side confirmed, TXC side owes `owed` coins with a signed payment on record. */
async function heldTrade(opts: { dead?: boolean; maker?: string; owed?: string; leg?: string; network?: string; price?: string } = {}) {
  const trade = uuid(), paid = uuid(), owedId = uuid(), amount = opts.owed ?? "0.00005452", leg = opts.leg ?? "txc";
  const coin = (++n).toString(16).padStart(64, "0"), raw = rawTx(coin, n), txid = btcSignedEvidence(raw).txid;
  await db!.unsafe(`INSERT INTO public.trades(id,status,maker_id,taker_id,amount,price,settle_started_at,issue_action_token,issue_action_until) VALUES($1,'disputed',$2,$3,$4,$5,now(),$6,now()+interval '5 minutes')`, [trade, opts.maker ?? MAKER, TAKER, amount, opts.price ?? "0.06", TOKEN]);
  await db!.unsafe(`INSERT INTO public.escrows(id,trade_id,leg,status,release_txid,confirmed_at,funded_amount,expected_amount) VALUES($1,$2,'tsd','released',$3,now(),0.00000327,0.00000327)`, [paid, trade, "9c".repeat(32)]);
  await db!.unsafe(`INSERT INTO public.escrows(id,trade_id,leg,status,release_txid,sent_raw,sent_network,sent_at,sent_from,claimed_at,expected_amount) VALUES($1,$2,$3::public.escrow_leg,'awaiting_funding',$4,$5,$6,now(),'Tfrom',now(),$7)`, [owedId, trade, leg, txid, raw, opts.network ?? "txc", amount]);
  await db!.unsafe(`INSERT INTO public.send_approvals(id,purpose,ref_id,leg,status,txid) VALUES($1,'trade_leg',$2,$3,'used',$4)`, [uuid(), trade, leg, txid]);
  await db!.unsafe(`INSERT INTO public.asset_capacity_holds(owner_kind,owner_id,user_id,asset,source_address,phase,amount) VALUES('escrow',$1,$2,'TXC','Tfrom','input',$3),('escrow',$1,$2,'TXC','Tfrom','adopted_fee',0.01),('escrow',$4,$2,'TSD','Tother','input',1)`, [owedId, TAKER, amount, paid]);
  await db!.unsafe("SELECT public.record_utxo_signed_inputs('txc',$1,$2)", [txid, raw]);
  if (opts.dead !== false) await db!.unsafe("SELECT public.settle_utxo_signed_tx('txc',$1,'dead',$2,0)", [txid, Buffer.from(coin, "hex").reverse().toString("hex")]);
  return { trade, owed: owedId, paid, txid, raw };
}
const close = (c: NonNullable<typeof db>, t: { trade: string; owed: string }, admin = ADMIN, token = TOKEN, conflict = CONFLICT, escrow = t.owed, approval = APPROVAL) =>
  c.unsafe("SELECT public.close_unpayable_trade($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6) AS o", [t.trade, token, escrow, admin, conflict, approval]);

suite("close an unpayable trade on real PostgreSQL (installed migration)", () => {
  beforeAll(async () => {
    await db!.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    await db!.unsafe(`DO $roles$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
    END $roles$; GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;`);
    await db!.unsafe(readFileSync(migration("_utxo_signed_input_fence.sql"), "utf8"));
    // Only the columns the rules read or write, with the live column types where they matter.
    await db!.unsafe(`CREATE TYPE public.trade_status AS ENUM('matched','both_funded','settled','disputed','arbitrated','timed_out');
      CREATE TYPE public.escrow_status AS ENUM('awaiting_funding','released');
      CREATE TYPE public.escrow_leg AS ENUM('tsd','txc','isk','usdc');
      CREATE TABLE public.profiles(id uuid PRIMARY KEY, closed_at timestamptz);
      CREATE TABLE public.user_roles(user_id uuid NOT NULL, role text NOT NULL);
      CREATE TABLE public.trades(id uuid PRIMARY KEY, status public.trade_status NOT NULL, maker_id uuid, taker_id uuid, amount numeric NOT NULL, price numeric NOT NULL, settle_started_at timestamptz, issue_action_token uuid, issue_action_until timestamptz);
      CREATE TABLE public.escrows(id uuid PRIMARY KEY, trade_id uuid NOT NULL, leg public.escrow_leg NOT NULL, status public.escrow_status NOT NULL DEFAULT 'awaiting_funding', expected_amount numeric, funded_amount numeric NOT NULL DEFAULT 0, confirmations integer NOT NULL DEFAULT 0,
        release_txid text, sent_raw text, sent_at timestamptz, sent_network text, sent_from text, sent_nonce bigint, rebroadcast_at timestamptz, claimed_at timestamptz, confirmed_at timestamptz);
      CREATE TABLE public.send_approvals(id uuid PRIMARY KEY, purpose text NOT NULL, ref_id uuid NOT NULL, leg text NOT NULL, status text NOT NULL, txid text, error text);
      CREATE TABLE public.trade_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), trade_id uuid NOT NULL, actor_id uuid, event text NOT NULL, detail jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE public.trade_issue_causes(trade_id uuid PRIMARY KEY, auto_cause text NOT NULL, cause text, lesson text, confirmed_by uuid, confirmed_at timestamptz, first_seen_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE public.asset_capacity_holds(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_kind text NOT NULL, owner_id uuid NOT NULL, user_id uuid NOT NULL, asset text NOT NULL, source_address text NOT NULL, phase text NOT NULL, amount numeric NOT NULL, released_at timestamptz, release_reason text, updated_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE public.asset_capacity_sessions(user_id uuid NOT NULL, asset text NOT NULL, source_address text NOT NULL);
      -- The installed release rule, copied from the live database (Dec 19, 2026).
      CREATE FUNCTION public.release_asset_capacity(_owner_kind text, _owner_id uuid, _reason text, _phase text DEFAULT NULL::text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
      DECLARE k RECORD;
      BEGIN
       FOR k IN SELECT DISTINCT user_id,asset,source_address FROM public.asset_capacity_holds WHERE owner_kind=_owner_kind AND owner_id=_owner_id AND released_at IS NULL AND (_phase IS NULL OR phase=_phase) LOOP
        PERFORM pg_advisory_xact_lock(hashtext('capacity:'||k.user_id::text||':'||k.asset||':'||k.source_address));
        DELETE FROM public.asset_capacity_sessions WHERE user_id=k.user_id AND asset=k.asset AND source_address=k.source_address;
        UPDATE public.asset_capacity_holds SET released_at=now(),release_reason=left(_reason,240),updated_at=now()
         WHERE owner_kind=_owner_kind AND owner_id=_owner_id AND user_id=k.user_id AND asset=k.asset AND source_address=k.source_address AND released_at IS NULL AND (_phase IS NULL OR phase=_phase);
       END LOOP;
      END $f$;
      INSERT INTO public.profiles(id) VALUES('${ADMIN}'),('${MAKER}'),('${TAKER}'),('${PLAIN}');
      INSERT INTO public.user_roles(user_id,role) VALUES('${ADMIN}','admin'),('${MAKER}','admin');`);
    await db!.unsafe(readFileSync(migration("_replace_dead_trade_payment.sql"), "utf8"));
    // CLOSE_UNPAYABLE_SQL lets the draft be checked here before it is applied anywhere.
    await db!.unsafe(readFileSync(process.env["CLOSE_UNPAYABLE_SQL"] ?? migration("_close_unpayable_trade.sql"), "utf8"));
    await db!.unsafe(readFileSync(migration("_replacement_native_floor_uc1.sql"), "utf8"));
  });
  afterAll(async () => { await Promise.all([db?.end(), other?.end()]); });

  test("trade 406b9c91's shape closes once: record kept, owed side cleared, its holds released, nothing retried", async () => {
    const t = await heldTrade();
    expect((await close(db!, t))[0]!.o).toBe("closed");
    const [tr] = await db!.unsafe("SELECT status::text AS s, issue_action_token, issue_action_until FROM public.trades WHERE id=$1", [t.trade]);
    expect(tr).toEqual({ s: "arbitrated", issue_action_token: null, issue_action_until: null });
    const [e] = await db!.unsafe("SELECT release_txid,sent_raw,sent_network,claimed_at,status::text AS status,funded_amount::text AS funded,confirmed_at FROM public.escrows WHERE id=$1", [t.owed]);
    expect(e).toEqual({ release_txid: null, sent_raw: null, sent_network: null, claimed_at: null, status: "awaiting_funding", funded: "0", confirmed_at: null });
    const [r] = await db!.unsafe("SELECT * FROM public.trade_unpayable_closures WHERE trade_id=$1", [t.trade]);
    expect(r).toMatchObject({ escrow_id: t.owed, leg: "txc", chain: "txc", owed_units: "5452", floor_units: 5460, old_txid: t.txid, old_raw: t.raw, conflict_txid: CONFLICT, paid_escrow_id: t.paid, paid_leg: "tsd", paid_txid: "9c".repeat(32), admin_id: ADMIN, owner_approval: APPROVAL });
    expect(Number(r!.owed_amount)).toBe(0.00005452);
    expect(r!.dead_reason).toMatch(/^conflict:/);
    // Only the owed side's holds are released; the paid side's rows are untouched.
    const holds = await db!.unsafe("SELECT owner_id, released_at IS NOT NULL AS released, release_reason FROM public.asset_capacity_holds WHERE owner_id IN ($1,$2) ORDER BY owner_id, phase", [t.owed, t.paid]);
    expect(holds.filter((h) => h.owner_id === t.owed).map((h) => h.released)).toEqual([true, true]);
    expect(holds.find((h) => h.owner_id === t.owed)!.release_reason).toMatch(/closed as unpayable/);
    expect(holds.filter((h) => h.owner_id === t.paid).map((h) => h.released)).toEqual([false]);
    expect((await db!.unsafe("SELECT release_txid, confirmed_at IS NOT NULL AS c FROM public.escrows WHERE id=$1", [t.paid]))[0]).toEqual({ release_txid: "9c".repeat(32), c: true });
    const [ev] = await db!.unsafe("SELECT event, actor_id, detail FROM public.trade_events WHERE trade_id=$1", [t.trade]);
    expect(ev).toMatchObject({ event: "closed_unpayable", actor_id: ADMIN });
    expect(ev!.detail).toMatchObject({ leg: "txc", floor_units: 5460, old_txid: t.txid });
    expect((await db!.unsafe("SELECT cause, auto_cause, confirmed_by FROM public.trade_issue_causes WHERE trade_id=$1", [t.trade]))[0]).toEqual({ cause: "below_network_minimum", auto_cause: "below_network_minimum", confirmed_by: ADMIN });
    // The used approval keeps its dead reference.
    expect((await db!.unsafe("SELECT status,txid FROM public.send_approvals WHERE ref_id=$1", [t.trade]))[0]).toEqual({ status: "used", txid: t.txid });
    // One use per trade, and the closed trade is out of reach of the other team rules.
    await expect(close(db!, t)).rejects.toThrow(/Only a held trade/);
    await db!.unsafe("UPDATE public.trades SET status='disputed', issue_action_token=$2, issue_action_until=now()+interval '5 minutes' WHERE id=$1", [t.trade, TOKEN]);
    await db!.unsafe("UPDATE public.escrows SET release_txid=$2,sent_raw=$3,sent_network='txc' WHERE id=$1", [t.owed, t.txid, t.raw]);
    await expect(close(db!, t)).rejects.toThrow(/already closed as unpayable/);
  });

  test("an amount the network can carry is never closed: the floor is checked in the rule itself", async () => {
    for (const owed of ["0.0000546", "0.00005461", "0.0001", "19.313"]) {
      const t = await heldTrade({ owed });
      await expect(close(db!, t)).rejects.toThrow(/can still be paid/);
      expect((await db!.unsafe("SELECT status::text AS s FROM public.trades WHERE id=$1", [t.trade]))[0]!.s).toBe("disputed");
    }
    expect((await close(db!, await heldTrade({ owed: "0.00005459" })))[0]!.o).toBe("closed");
    expect((await db!.unsafe("SELECT public.trade_dust_floor_units('txc') AS t, public.trade_dust_floor_units('isk') AS i, public.trade_dust_floor_units('tsd') AS s, public.trade_dust_floor_units('ltc') AS l"))[0]).toEqual({ t: 5460, i: 5460, s: null, l: null });
  });

  test("only a native TXC or ISK side whose amount matches the trade's own terms", async () => {
    // A TSD side travels on the TXC network but is not TXC: a small TSD amount is not dust.
    const tsd = await heldTrade({ leg: "tsd", owed: "0.00001" });
    await db!.unsafe("UPDATE public.escrows SET leg='usdc' WHERE id=$1", [tsd.paid]);
    await expect(close(db!, tsd)).rejects.toThrow(/Only a native TXC or ISK side/);
    const edited = await heldTrade();
    await db!.unsafe("UPDATE public.escrows SET expected_amount=0.00001 WHERE id=$1", [edited.owed]);
    await expect(close(db!, edited)).rejects.toThrow(/does not match the trade's terms/);
    const none = await heldTrade();
    await db!.unsafe("UPDATE public.escrows SET expected_amount=NULL WHERE id=$1", [none.owed]);
    await expect(close(db!, none)).rejects.toThrow(/not recorded/);
    // A quote-side amount (amount × price) is accepted as the trade's own terms too.
    const quote = await heldTrade({ owed: "0.00005", price: "1" });
    await db!.unsafe("UPDATE public.trades SET amount=0.0005, price=0.1 WHERE id=$1", [quote.trade]).catch(() => undefined);
    expect((await close(db!, quote))[0]!.o).toBe("closed");
  });

  test("the same preconditions as replacing a dead payment", async () => {
    const waiting = await heldTrade({ dead: false });
    await expect(close(db!, waiting)).rejects.toThrow(/not proved dead/);
    await db!.unsafe("SELECT public.settle_utxo_signed_tx('txc',$1,'confirmed')", [waiting.txid]);
    await expect(close(db!, waiting)).rejects.toThrow(/not proved dead/);
    const unknown = await heldTrade();
    await db!.unsafe("UPDATE public.escrows SET release_txid=$2 WHERE id=$1", [unknown.owed, "e".repeat(64)]);
    await db!.unsafe("UPDATE public.send_approvals SET txid=$2 WHERE ref_id=$1", [unknown.trade, "e".repeat(64)]);
    await expect(close(db!, unknown)).rejects.toThrow(/not in the signed-coin record/);

    const t = await heldTrade();
    await expect(close(db!, t, PLAIN)).rejects.toThrow(/Only an admin/);
    await expect(close(db!, t, ADMIN, uuid())).rejects.toThrow(/Another team action/);
    const own = await heldTrade({ maker: MAKER });
    await expect(close(db!, own, MAKER)).rejects.toThrow(/own trade/);
    await expect(close(db!, t, ADMIN, TOKEN, CONFLICT, t.paid)).rejects.toThrow(/no unconfirmed TXC or ISK payment/);
    await expect(close(db!, t, ADMIN, TOKEN, t.txid)).rejects.toThrow(/dead payment itself/);
    await expect(close(db!, t, ADMIN, TOKEN, "xyz")).rejects.toThrow(/Invalid closure request/);
    await expect(close(db!, t, ADMIN, TOKEN, CONFLICT, t.owed, "ok")).rejects.toThrow(/owner's approval/);
    const live = uuid();
    await db!.unsafe("INSERT INTO public.send_approvals(id,purpose,ref_id,leg,status) VALUES($1,'trade_leg',$2,'txc','approved')", [live, t.trade]);
    await expect(close(db!, t)).rejects.toThrow(/Another approval or payment/);
    await db!.unsafe("UPDATE public.send_approvals SET status='used', txid=$2 WHERE id=$1", [live, "9".repeat(64)]);
    await expect(close(db!, t)).rejects.toThrow(/Another approval or payment/);
    await db!.unsafe("DELETE FROM public.send_approvals WHERE id=$1", [live]);
    await db!.unsafe("UPDATE public.escrows SET confirmed_at=NULL WHERE id=$1", [t.paid]);
    await expect(close(db!, t)).rejects.toThrow(/other side must be paid and confirmed/);
    await db!.unsafe("UPDATE public.escrows SET confirmed_at=now() WHERE id=$1", [t.paid]);
    await db!.unsafe("UPDATE public.trades SET issue_action_until=now()-interval '1 second' WHERE id=$1", [t.trade]);
    await expect(close(db!, t)).rejects.toThrow(/Another team action/);
    await db!.unsafe("UPDATE public.trades SET issue_action_until=now()+interval '5 minutes', status='both_funded' WHERE id=$1", [t.trade]);
    await expect(close(db!, t)).rejects.toThrow(/Only a held trade/);
    // Refused attempts leave no record and no released hold.
    expect((await db!.unsafe("SELECT count(*)::int AS n FROM public.trade_unpayable_closures WHERE trade_id=$1", [t.trade]))[0]!.n).toBe(0);
    expect((await db!.unsafe("SELECT count(*)::int AS n FROM public.asset_capacity_holds WHERE owner_id=$1 AND released_at IS NOT NULL", [t.owed]))[0]!.n).toBe(0);
  });

  test("a side whose dead payment was already replaced cannot be closed, and a closed trade cannot be replaced", async () => {
    const t = await heldTrade({ owed: "19.313" });
    await db!.unsafe("SELECT public.replace_dead_trade_payment($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5)", [t.trade, TOKEN, t.owed, ADMIN, CONFLICT]);
    await expect(close(db!, t)).rejects.toThrow(/no unconfirmed TXC or ISK payment/);
    const c = await heldTrade();
    await expect(db!.unsafe("SELECT public.replace_dead_trade_payment($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5)", [c.trade, TOKEN, c.owed, ADMIN, CONFLICT])).rejects.toThrow(/Use Close unpayable trade/);
    await close(db!, c);
    await expect(db!.unsafe("SELECT public.replace_dead_trade_payment($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5)", [c.trade, TOKEN, c.owed, ADMIN, CONFLICT])).rejects.toThrow(/Only a held trade/);
  });

  test("two admins at once: exactly one closure is recorded", async () => {
    const t = await heldTrade();
    const results = await Promise.allSettled([close(db!, t), close(other!, t)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await db!.unsafe("SELECT count(*)::int AS n FROM public.trade_unpayable_closures WHERE trade_id=$1", [t.trade]))[0]!.n).toBe(1);
    expect((await db!.unsafe("SELECT count(*)::int AS n FROM public.trade_events WHERE trade_id=$1", [t.trade]))[0]!.n).toBe(1);
  });

  test("the record is permanent and only the server role can run the rule", async () => {
    await expect(db!.unsafe("UPDATE public.trade_unpayable_closures SET conflict_txid=conflict_txid")).rejects.toThrow(/permanent/);
    await expect(db!.unsafe("DELETE FROM public.trade_unpayable_closures")).rejects.toThrow(/permanent/);
    await expect(db!.unsafe("TRUNCATE public.trade_unpayable_closures")).rejects.toThrow(/permanent/);
    const grants = await db!.unsafe(`SELECT r.rolname, has_function_privilege(r.rolname,'public.close_unpayable_trade(uuid,uuid,uuid,uuid,text,text)','EXECUTE') AS run,
      has_table_privilege(r.rolname,'public.trade_unpayable_closures','SELECT') AS read, has_table_privilege(r.rolname,'public.trade_unpayable_closures','INSERT') AS write
      FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role') ORDER BY 1`);
    expect(grants.map((g) => ({ ...g }))).toEqual([
      { rolname: "anon", run: false, read: false, write: false },
      { rolname: "authenticated", run: false, read: false, write: false },
      { rolname: "service_role", run: true, read: true, write: false },
    ]);
  });
});
