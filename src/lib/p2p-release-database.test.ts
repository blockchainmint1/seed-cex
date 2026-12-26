import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import postgres from "postgres";

// Explicit opt-in to a disposable LOCAL database. Never use the Cloud connection.
const url = process.env["TP1_LOCAL_TEST_URL"];
if (url && !url.startsWith("postgres://nobody@127.0.0.1:55432/"))
  throw new Error("P2P races require the isolated local test database");
const suite = url ? describe : describe.skip;
const control = url
  ? postgres(url, { max: 1, connection: { application_name: "p2p-control" } })
  : null;
const a = url ? postgres(url, { max: 1, connection: { application_name: "p2p-a" } }) : null;
const b = url ? postgres(url, { max: 1, connection: { application_name: "p2p-b" } }) : null;

const admin = "11111111-1111-1111-1111-111111111111";
const admin2 = "55555555-5555-5555-5555-555555555555";
const seller = "22222222-2222-2222-2222-222222222222";
const buyer = "33333333-3333-3333-3333-333333333333";
const link = "44444444-4444-4444-4444-444444444444";
const from = "seller-txc-address";
const to = "buyer-txc-address";

/** Waits until the named connection is blocked on the trade's row lock, asking through another connection. */
async function blockedByRowLock(
  waiting: "p2p-b" | "p2p-control" = "p2p-b",
  via: NonNullable<typeof control> = control!,
) {
  for (let i = 0; i < 400; i++) {
    const rows = await via.unsafe(
      "SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'",
      [waiting],
    );
    if (rows.length) return;
  }
  throw new Error(`${waiting} never reached the trade lock`);
}

/**
 * Starts a competing call and records how it ends from the moment it is launched (audit SEEDS-021).
 * The competing call answers on its own connection, so its rejection can arrive before the test's
 * next line runs. A rejection with nothing listening fails the test with the very error it expects;
 * observed from launch, it can't. The result keeps the database's own message for the assertion.
 */
function watch<T>(call: PromiseLike<T>): Promise<{ ended: "completed"; value: T } | { ended: "rejected"; reason: string }> {
  return Promise.resolve(call).then(
    (value) => ({ ended: "completed" as const, value }),
    (error: unknown) => ({ ended: "rejected" as const, reason: error instanceof Error ? error.message : String(error) }),
  );
}

async function fixture(systemError: string | null = "Invalid capacity reservation") {
  const trade = crypto.randomUUID();
  const source = crypto.randomUUID();
  const codeAt = new Date().toISOString();
  await control!.unsafe(
    `INSERT INTO public.p2p_trades(id,seller_id,buyer_id,asset,crypto_amount,buyer_address,status,expires_at)
    VALUES($1,$2,$3,'TXC',25,$4,'disputed',now()+interval '1 hour')`,
    [trade, seller, buyer, to],
  );
  await control!.unsafe(
    `INSERT INTO public.send_approvals(id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,status,meta,expires_at,used_at,error)
    VALUES($1,$2,$3,'p2p_release',$4,'txc','TXC',25,$5,$6,'used','{}',now()-interval '1 minute',now()-interval '2 minutes',$7)`,
    [source, seller, link, trade, from, to, systemError],
  );
  return { trade, source, codeAt };
}

async function force(
  f: { trade: string; source: string; codeAt: string },
  overrides: {
    leg?: string;
    from?: string;
    codeAt?: string;
    admin?: string;
    forSeller?: boolean | null;
  } = {},
) {
  const rows = await control!.unsafe(
    "SELECT public.force_p2p_release($1,$2,$3,$4,$5,$6,$7,$8)::text AS id",
    [
      f.trade,
      overrides.admin ?? admin,
      overrides.codeAt ?? f.codeAt,
      f.source,
      link,
      overrides.leg ?? "txc",
      overrides.from ?? from,
      overrides.forSeller === undefined ? true : overrides.forSeller,
    ],
  );
  return rows[0]!.id as string;
}

async function ordinaryApproval(f: { trade: string }) {
  const id = crypto.randomUUID();
  await control!.unsafe(
    `INSERT INTO public.send_approvals(id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,status,meta,expires_at)
    VALUES($1,$2,$3,'p2p_release',$4,'txc','TXC',25,$5,$6,'approved','{}',now()+interval '15 minutes')`,
    [id, seller, link, f.trade, from, to],
  );
  return id;
}

function claim(id: string, client: NonNullable<typeof control> = control!) {
  return client.unsafe("SELECT * FROM public.claim_p2p_release($1)", [id]);
}

suite("P2P release real PostgreSQL races (isolated schema, exact installed functions)", () => {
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
    CREATE TABLE public.hme_links(id uuid PRIMARY KEY,user_id uuid,status text);
    CREATE TABLE public.pocket_addresses(link_id uuid,user_id uuid,coin text,address text);
    CREATE TABLE public.p2p_trades(id uuid PRIMARY KEY,seller_id uuid,buyer_id uuid,asset text,crypto_amount numeric,buyer_address text,status text,resolution text,resolved_by uuid,expires_at timestamptz,cancelled_at timestamptz,reserve_asset text,reserve_amount numeric,conversion_route_id uuid);
    CREATE TABLE public.send_approvals(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,link_id uuid,purpose text,ref_id uuid,leg text,asset text,amount numeric,
      from_address text,to_address text,status text,meta jsonb DEFAULT '{}',expires_at timestamptz,
      telegram_chat_id bigint,telegram_message_id bigint,needs_pin boolean DEFAULT false,needs_tap boolean DEFAULT true,
      pin_verified_at timestamptz,tap_verified_at timestamptz,created_at timestamptz DEFAULT now(),decided_at timestamptz,
      used_at timestamptz,txid text,error text
    );
    CREATE UNIQUE INDEX send_approvals_one_live ON public.send_approvals(purpose,ref_id,leg) WHERE status IN ('pending','approved');
    INSERT INTO public.profiles(id,display_name) VALUES('${admin}','Admin'),('${admin2}','Second admin'),('${seller}','Seller'),('${buyer}','Buyer');
    INSERT INTO public.user_roles(user_id,role) VALUES('${admin}','admin'),('${admin2}','admin');
    INSERT INTO public.hme_links(id,user_id,status) VALUES('${link}','${seller}','active');
    INSERT INTO public.pocket_addresses(link_id,user_id,coin,address) VALUES('${link}','${seller}','TXC','${from}'),('${link}','${seller}','BTC','seller-btc-address');`);
    // Audit RS1 / TS1: the emergency-release table, guards and functions come from the deployed files, never a hand copy.
    // Every migration that redefines force_p2p_release is installed in filename order, so the suite can never drift
    // back onto an older version of the function the way it did after the mirrored-sales change.
    const base = [
      "0235_p2p_emergency_release.sql",
      "0236_p2p_forced_release_source_index.sql",
      "0237_p2p_emergency_release_leg_match.sql",
      "0238_p2p_emergency_code_single_use.sql",
      "0239_p2p_release_trade_wide_claims.sql",
      "0240_p2p_claim_exact_pocket_terms.sql",
      "0241_p2p_emergency_retry_admin_id_cast.sql",
      "0247_p2p_btc_real_bitcoin.sql",
    ];
    const redefinitions = readdirSync("drizzle/migrations")
      .filter((f) => f.endsWith(".sql") && !base.includes(f))
      .filter((f) =>
        readFileSync(`drizzle/migrations/${f}`, "utf8").includes(
          "CREATE OR REPLACE FUNCTION public.force_p2p_release",
        ),
      )
      .sort();
    expect(redefinitions.length).toBeGreaterThan(0);
    for (const file of [...base, ...redefinitions]) {
      await control!.unsafe(readFileSync(`drizzle/migrations/${file}`, "utf8"));
    }
  });
  afterAll(async () => {
    await Promise.all([control?.end(), a?.end(), b?.end()]);
  });
  afterEach(async () => {
    await Promise.all([a!.unsafe("ROLLBACK"), b!.unsafe("ROLLBACK")]);
    await control!.unsafe(
      "ALTER TABLE public.p2p_forced_releases DISABLE TRIGGER p2p_forced_releases_history; DELETE FROM public.p2p_forced_releases; ALTER TABLE public.p2p_forced_releases ENABLE TRIGGER p2p_forced_releases_history; DELETE FROM public.send_approvals; DELETE FROM public.p2p_trades; UPDATE public.hme_links SET status='active'",
    );
  });

  test("a recorded Seeds fault creates one exact-terms emergency authorization", async () => {
    const f = await fixture();
    const approval = await force(f);
    const rows = await control!.unsafe(
      "SELECT * FROM public.p2p_forced_releases WHERE approval_id=$1",
      [approval],
    );
    expect(rows.length).toBe(1);
    expect(rows[0]!.admin_id).toBe(admin);
    expect(rows[0]!.amount).toBe("25.00000000");
    expect(rows[0]!.from_address).toBe(from);
    expect(rows[0]!.to_address).toBe(to);
    expect(rows[0]!.for_seller).toBe(true);
    expect(await force(f)).toBe(approval); // live retry returns the same authorization
    expect(await force(f, { admin: admin2, codeAt: new Date().toISOString() })).toBe(approval);
    expect(
      (
        await control!.unsafe(
          "SELECT count(*)::int AS n, min(admin_id::text) AS admin FROM public.p2p_forced_releases WHERE approval_id=$1",
          [approval],
        )
      )[0],
    ).toMatchObject({ n: 1, admin });
    expect(
      (
        await control!.unsafe(
          "SELECT status,resolution,resolved_by,release_for_seller FROM public.p2p_trades WHERE id=$1",
          [f.trade],
        )
      )[0],
    ).toMatchObject({
      status: "disputed",
      resolution: "release_by_arbitration",
      resolved_by: admin,
      release_for_seller: true,
    });
  });

  test("the admin's ruling is required, recorded on the trade and the evidence, and cannot be reversed on retry", async () => {
    const f = await fixture();
    await expect(force(f, { forSeller: null })).rejects.toThrow(
      /for the seller or against them/,
    );
    const approval = await force(f, { forSeller: false });
    expect(
      (
        await control!.unsafe(
          "SELECT for_seller FROM public.p2p_forced_releases WHERE approval_id=$1",
          [approval],
        )
      )[0]!.for_seller,
    ).toBe(false);
    expect(
      (
        await control!.unsafe(
          "SELECT release_for_seller FROM public.p2p_trades WHERE id=$1",
          [f.trade],
        )
      )[0]!.release_for_seller,
    ).toBe(false);
    // A retry that flips the recorded judgement is refused; the ruling the admin made stands.
    await expect(
      force(f, { forSeller: true, codeAt: new Date().toISOString() }),
    ).rejects.toThrow(/evidence is incomplete/);
    // The same ruling still returns the same authorization, never a second one.
    expect(await force(f, { forSeller: false, codeAt: new Date().toISOString() })).toBe(approval);
  });

  test("member errors, wrong coin legs and unverified source addresses cannot authorize an emergency", async () => {
    const member = await fixture("Not enough TXC available to send. Nothing was sent.");
    await expect(force(member)).rejects.toThrow(/technical failure does not match/);
    const wrongLeg = await fixture();
    await expect(force(wrongLeg, { leg: "isk" })).rejects.toThrow(/does not match the trade asset/);
    const wrongFrom = await fixture();
    await expect(force(wrongFrom, { from: "some-other-address" })).rejects.toThrow(
      /source address is not verified/,
    );
  });

  test("changed amounts and revoked wallet links cannot be claimed", async () => {
    const wrong = await fixture();
    const ordinary = await ordinaryApproval(wrong);
    await control!.unsafe("UPDATE public.send_approvals SET amount=26 WHERE id=$1", [ordinary]);
    await expect(claim(ordinary)).rejects.toThrow(/terms do not match the trade/);
    const stale = await fixture();
    const emergency = await force(stale);
    await control!.unsafe("UPDATE public.hme_links SET status='revoked' WHERE id=$1", [link]);
    await expect(claim(emergency)).rejects.toThrow(/no longer verified/);
  });

  test("a BTC release is claimed only as real Bitcoin from the seller's verified BTC pocket", async () => {
    const insert = async (leg: string, source: string) => {
      const trade = crypto.randomUUID();
      const approval = crypto.randomUUID();
      await control!.unsafe(`INSERT INTO public.p2p_trades(id,seller_id,buyer_id,asset,crypto_amount,buyer_address,status,expires_at)
        VALUES($1,$2,$3,'BTC',0.01,$4,'paid',now()+interval '1 hour')`, [trade, seller, buyer, to]);
      await control!.unsafe(`INSERT INTO public.send_approvals(id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,status,meta,expires_at)
        VALUES($1,$2,$3,'p2p_release',$4,$5,'BTC',0.01,$6,$7,'approved','{}',now()+interval '15 minutes')`, [approval, seller, link, trade, leg, source, to]);
      return approval;
    };
    // The retired wrapped token is refused, and so is real Bitcoin "from" the TEXITcoin pocket address.
    await expect(claim(await insert("wbtc", from))).rejects.toThrow(/coin leg does not match/);
    await expect(claim(await insert("btc", from))).rejects.toThrow(/no longer verified/);
    const claimed = await claim(await insert("btc", "seller-btc-address"));
    expect(claimed[0]).toMatchObject({ status: "used", asset: "BTC", leg: "btc" });
  });

  test("a late ordinary approval cannot be claimed during or after an emergency ruling", async () => {
    const f = await fixture();
    const emergency = await force(f);
    expect((await claim(emergency))[0]!.status).toBe("used");
    const late = await ordinaryApproval(f);
    await expect(
      control!.unsafe("SELECT public.guard_p2p_release_request($1)", [late]),
    ).rejects.toThrow(/Another release ruling or payment/);
    await expect(claim(late)).rejects.toThrow(/already in progress/);
    await control!.unsafe(
      "UPDATE public.send_approvals SET error='terminal pre-broadcast failure' WHERE id=$1",
      [emergency],
    );
    await expect(claim(late)).rejects.toThrow(/emergency ruling blocks/);
  });

  test("a claimed ordinary send wins against admin cancellation", async () => {
    const f = await fixture();
    const ordinary = await ordinaryApproval(f);
    await a!.unsafe("BEGIN");
    await a!.unsafe("SELECT id FROM public.p2p_trades WHERE id=$1 FOR UPDATE", [f.trade]);
    expect((await claim(ordinary, a!))[0]!.status).toBe("used");
    const cancelling = watch(
      b!
        .unsafe("SELECT public.cancel_p2p_trade($1,$2,'refund_by_arbitration')", [f.trade, admin])
        .execute(),
    );
    await blockedByRowLock();
    await a!.unsafe("COMMIT");
    expect(await cancelling).toEqual({
      ended: "rejected",
      reason: expect.stringMatching(/already claimed or recorded/),
    });
    expect(
      (await control!.unsafe("SELECT status FROM public.p2p_trades WHERE id=$1", [f.trade]))[0]!
        .status,
    ).toBe("disputed");
  });

  test("cancellation wins against a later ordinary claim", async () => {
    const f = await fixture();
    const ordinary = await ordinaryApproval(f);
    await a!.unsafe("BEGIN");
    await a!.unsafe("SELECT id FROM public.p2p_trades WHERE id=$1 FOR UPDATE", [f.trade]);
    expect(
      (
        await a!.unsafe("SELECT public.cancel_p2p_trade($1,$2,'refund_by_arbitration') AS ok", [
          f.trade,
          admin,
        ])
      )[0]!.ok,
    ).toBe(true);
    const claiming = watch(claim(ordinary, b!).execute());
    await blockedByRowLock();
    await a!.unsafe("COMMIT");
    expect(await claiming).toEqual({
      ended: "rejected",
      reason: expect.stringMatching(/trade is closed/),
    });
  });

  test("an emergency ruling cannot overtake an ordinary send already claimed", async () => {
    const f = await fixture();
    const ordinary = await ordinaryApproval(f);
    await a!.unsafe("BEGIN");
    await a!.unsafe("SELECT id FROM public.p2p_trades WHERE id=$1 FOR UPDATE", [f.trade]);
    expect((await claim(ordinary, a!))[0]!.status).toBe("used");
    const forcing = watch(
      control!
        .unsafe("SELECT public.force_p2p_release($1,$2,$3,$4,$5,'txc',$6,true)", [
          f.trade,
          admin,
          f.codeAt,
          f.source,
          link,
          from,
        ])
        .execute(),
    );
    // The ruling runs on the control connection, so the free connection confirms it is waiting on
    // the trade lock before the ordinary send commits: the ruling is decided after the claim, not before.
    await blockedByRowLock("p2p-control", b!);
    await a!.unsafe("COMMIT");
    expect(await forcing).toEqual({
      ended: "rejected",
      reason: expect.stringMatching(/already in progress|ordinary release started first/),
    });
  });

  test("one code proof cannot authorize two trades and a txid blocks every retry", async () => {
    const first = await fixture();
    const second = await fixture();
    const approval = await force(first);
    await expect(force(second, { codeAt: first.codeAt })).rejects.toThrow(/duplicate key/);
    await control!.unsafe("UPDATE public.send_approvals SET txid='saved-transaction' WHERE id=$1", [
      approval,
    ]);
    await expect(force(first, { codeAt: new Date().toISOString() })).rejects.toThrow(
      /transaction is already recorded/,
    );
  });

  test("forced metadata and audit history cannot be edited or truncated", async () => {
    const f = await fixture();
    const approval = await force(f);
    await expect(
      control!.unsafe("UPDATE public.send_approvals SET meta='{}' WHERE id=$1", [approval]),
    ).rejects.toThrow(/metadata is permanent/);
    await expect(
      control!.unsafe("UPDATE public.p2p_forced_releases SET amount=1 WHERE approval_id=$1", [
        approval,
      ]),
    ).rejects.toThrow(/records are append-only/);
    await expect(control!.unsafe("TRUNCATE public.p2p_forced_releases")).rejects.toThrow(
      /records are append-only/,
    );
  });

  test("the protected functions and audit truncation stay server-only", async () => {
    const rows = await control!.unsafe(`SELECT
      has_function_privilege('anon','public.claim_p2p_release(uuid)','EXECUTE') AS anon_claim,
      has_function_privilege('authenticated','public.force_p2p_release(uuid,uuid,timestamptz,uuid,uuid,text,text,boolean)','EXECUTE') AS member_force,
      has_function_privilege('service_role','public.claim_p2p_release(uuid)','EXECUTE') AS service_claim,
      has_table_privilege('service_role','public.p2p_forced_releases','TRUNCATE') AS service_truncate`);
    expect(rows[0]).toMatchObject({
      anon_claim: false,
      member_force: false,
      service_claim: true,
      service_truncate: false,
    });
  });
});
