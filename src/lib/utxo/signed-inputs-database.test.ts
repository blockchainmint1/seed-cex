import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import postgres from "postgres";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { btcSignedEvidence } from "@/lib/btc/payment.server";

// Audit SI1. Runs only against the disposable local database (never member records).
const url = process.env["TP1_LOCAL_TEST_URL"];
const suite = url ? describe : describe.skip;
let control: ReturnType<typeof postgres> | undefined, a: ReturnType<typeof postgres> | undefined, b: ReturnType<typeof postgres> | undefined;
if (url) {
  control = postgres(url, { max: 1, onnotice: () => undefined });
  a = postgres(url, { max: 1, onnotice: () => undefined, connection: { application_name: "si1-a" } });
  b = postgres(url, { max: 1, onnotice: () => undefined, connection: { application_name: "si1-b" } });
}

let n = 0;
const coin = () => ({ txid: (++n).toString(16).padStart(64, "0"), vout: n % 3 });
/** A plain (no witness) transaction spending the given coins; `tag` makes different payments differ. */
function rawTx(inputs: Array<{ txid: string; vout: number }>, tag: number): string {
  const le32 = (v: number) => { const x = new Uint8Array(4); new DataView(x.buffer).setUint32(0, v, true); return bytesToHex(x); };
  const ins = inputs.map((i) => bytesToHex(hexToBytes(i.txid).reverse()) + le32(i.vout) + "00" + "ffffffff").join("");
  return "01000000" + inputs.length.toString(16).padStart(2, "0") + ins + "01" + le32(tag) + "00000000" + "00" + "00000000";
}
const record = (c: NonNullable<typeof control>, raw: string, chain = "txc") =>
  c.unsafe("SELECT public.record_utxo_signed_inputs($1,$2,$3) AS ok", [chain, btcSignedEvidence(raw).txid, raw]);
const live = async (txid: string) => (await control!.unsafe("SELECT count(*)::int AS n FROM public.utxo_signed_inputs WHERE txid=$1 AND released_at IS NULL", [txid]))[0]!.n;

const ADMIN = "11111111-1111-4111-8111-111111111111", MEMBER = "22222222-2222-4222-8222-222222222222", CLOSED = "33333333-3333-4333-8333-333333333333";
const releaseHeld = (c: NonNullable<typeof control>, txid: string, admin: string, reason: string, owners: string[], chain = "txc") =>
  c.unsafe("SELECT public.release_refused_utxo_signed_tx($1,$2,$3::uuid,$4,$5::uuid[]) AS o", [chain, txid, admin, reason, `{${owners.join(",")}}`]);

suite("SI1 signed-coin fence on real PostgreSQL (installed migration)", () => {
  beforeAll(async () => {
    await control!.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    await control!.unsafe(`DO $roles$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
    END $roles$; GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;`);
    // SIGNED_COINS_SQL lets the draft be checked here before it is applied anywhere.
    const file = process.env["SIGNED_COINS_SQL"]
      ?? `drizzle/migrations/${readdirSync("drizzle/migrations").find((f) => f.endsWith("_utxo_signed_input_fence.sql"))}`;
    await control!.unsafe(readFileSync(file, "utf8"));
    // Audit SI3: the supervised release, with the two tables its admin check reads.
    await control!.unsafe(`CREATE TABLE public.profiles(id uuid PRIMARY KEY, closed_at timestamptz); CREATE TABLE public.user_roles(user_id uuid NOT NULL, role text NOT NULL);
      INSERT INTO public.profiles(id,closed_at) VALUES('${ADMIN}',NULL),('${MEMBER}',NULL),('${CLOSED}',now());
      INSERT INTO public.user_roles(user_id,role) VALUES('${ADMIN}','admin'),('${CLOSED}','admin');`);
    const release = process.env["SIGNED_RELEASE_SQL"]
      ?? `drizzle/migrations/${readdirSync("drizzle/migrations").find((f) => f.endsWith("_utxo_signed_supervised_release.sql"))}`;
    await control!.unsafe(readFileSync(release, "utf8"));
  });
  afterAll(async () => { await Promise.all([control?.end(), a?.end(), b?.end()]); });

  test("the same bytes again are fine; a different payment on a held coin is refused", async () => {
    const shared = coin(), first = rawTx([shared, coin()], 1), second = rawTx([coin(), shared], 2);
    expect((await record(control!, first))[0]!.ok).toBe(true);
    expect((await record(control!, first))[0]!.ok).toBe(true);
    expect(await live(btcSignedEvidence(first).txid)).toBe(2);
    await expect(record(control!, second)).rejects.toThrow(/already reserved by another Seeds payment/);
    // The refused payment left nothing behind, not even its other coin.
    expect((await control!.unsafe("SELECT count(*)::int AS n FROM public.utxo_signed_transactions WHERE txid=$1", [btcSignedEvidence(second).txid]))[0]!.n).toBe(0);
    // The same coin id on another chain is a different coin.
    expect((await record(control!, rawTx([shared], 3), "isk"))[0]!.ok).toBe(true);
  });

  test("two payments signed at the same moment over one coin: exactly one wins", async () => {
    const shared = coin(), one = rawTx([shared], 10), two = rawTx([shared], 11);
    await a!.unsafe("BEGIN");
    await record(a!, one);
    const other = record(b!, two).execute();
    for (let i = 0; i < 50; i++) {
      if ((await control!.unsafe("SELECT 1 FROM pg_stat_activity WHERE application_name='si1-b' AND wait_event_type='Lock'")).length) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    await a!.unsafe("COMMIT");
    await expect(other).rejects.toThrow(/already reserved by another Seeds payment/);
    expect((await control!.unsafe("SELECT txid FROM public.utxo_signed_inputs WHERE prev_txid=$1 AND chain='txc' AND released_at IS NULL", [shared.txid])).map((r) => r.txid)).toEqual([btcSignedEvidence(one).txid]);
  });

  test("the transaction id is hashed from the bytes, never taken on trust", async () => {
    const raw = rawTx([coin()], 20);
    await expect(control!.unsafe("SELECT public.record_utxo_signed_inputs('txc',$1,$2)", ["f".repeat(64), raw])).rejects.toThrow(/does not match its transaction id/);
    await expect(control!.unsafe("SELECT public.record_utxo_signed_inputs('btc',$1,$2)", [btcSignedEvidence(raw).txid, raw])).rejects.toThrow(/Invalid signed payment evidence/);
    await expect(control!.unsafe("SELECT public.record_utxo_signed_inputs('txc',$1,$2)", [btcSignedEvidence(raw).txid, raw + "00"])).rejects.toThrow();
    // Witness bytes: the id leaves the witness out, as the network does.
    const witness = "01000000" + "0001" + "01" + "11".repeat(32) + "00000000" + "00" + "ffffffff" + "01" + "0100000000000000" + "00" + "01" + "02" + "abcd" + "00000000";
    expect((await control!.unsafe("SELECT public.utxo_raw_txid($1) AS id", [witness]))[0]!.id).toBe(btcSignedEvidence(witness).txid);
    expect((await record(control!, witness))[0]!.ok).toBe(true);
  });

  test("coins come back only on a final outcome", async () => {
    const kept = coin(), spent = coin(), raw = rawTx([kept, spent], 30), id = btcSignedEvidence(raw).txid;
    await record(control!, raw);
    expect((await control!.unsafe("SELECT public.settle_utxo_signed_tx('txc',$1,'checked') AS o", [id]))[0]!.o).toBe("waiting");
    expect(await live(id)).toBe(2);
    await expect(control!.unsafe("SELECT public.settle_utxo_signed_tx('txc',$1,'timeout')", [id])).rejects.toThrow(/Unknown outcome/);
    // "Dead" needs one of this payment's own held coins as the spent one.
    await expect(control!.unsafe("SELECT public.settle_utxo_signed_tx('txc',$1,'dead',$2,0)", [id, "e".repeat(64)])).rejects.toThrow(/not one this payment holds/);
    await expect(control!.unsafe("SELECT public.settle_utxo_signed_tx('txc',$1,'dead')", [id])).rejects.toThrow(/not one this payment holds/);
    expect((await control!.unsafe("SELECT public.settle_utxo_signed_tx('txc',$1,'dead',$2,$3) AS o", [id, spent.txid, spent.vout]))[0]!.o).toBe("dead");
    expect(await live(id)).toBe(0);
    // A dead payment's bytes are never sent again, and its outcome never changes.
    await expect(record(control!, raw)).rejects.toThrow(/can never confirm/);
    expect((await control!.unsafe("SELECT public.settle_utxo_signed_tx('txc',$1,'confirmed') AS o", [id]))[0]!.o).toBe("dead");
    // Its surviving coin can now be claimed by a fresh payment.
    expect((await record(control!, rawTx([kept], 31)))[0]!.ok).toBe(true);

    const buried = rawTx([coin()], 32), bid = btcSignedEvidence(buried).txid;
    await record(control!, buried);
    expect((await control!.unsafe("SELECT public.settle_utxo_signed_tx('txc',$1,'confirmed') AS o", [bid]))[0]!.o).toBe("confirmed");
    expect(await live(bid)).toBe(0);
    expect((await record(control!, buried))[0]!.ok).toBe(true);
    expect(await live(bid)).toBe(0);
  });

  test("the history is permanent and closed to every role but the two server rules", async () => {
    const raw = rawTx([coin()], 40), id = btcSignedEvidence(raw).txid;
    await record(control!, raw);
    await expect(control!.unsafe("DELETE FROM public.utxo_signed_inputs WHERE txid=$1", [id])).rejects.toThrow(/permanent/);
    await expect(control!.unsafe("UPDATE public.utxo_signed_inputs SET txid=$2 WHERE txid=$1", [id, id])).resolves.toBeDefined();
    await expect(control!.unsafe("UPDATE public.utxo_signed_inputs SET vout=vout+1 WHERE txid=$1", [id])).rejects.toThrow(/permanent/);
    await expect(control!.unsafe("UPDATE public.utxo_signed_transactions SET raw='00' WHERE txid=$1", [id])).rejects.toThrow(/permanent/);
    await expect(control!.unsafe("TRUNCATE public.utxo_signed_inputs")).rejects.toThrow(/permanent/);
    for (const role of ["anon", "authenticated"]) {
      await control!.unsafe(`SET ROLE ${role}`);
      await expect(control!.unsafe("SELECT 1 FROM public.utxo_signed_inputs")).rejects.toThrow(/permission denied/);
      await expect(record(control!, raw)).rejects.toThrow(/permission denied/);
      await expect(control!.unsafe("SELECT public.settle_utxo_signed_tx('txc',$1,'confirmed')", [id])).rejects.toThrow(/permission denied/);
      await control!.unsafe("RESET ROLE");
    }
    await control!.unsafe("SET ROLE service_role");
    await expect(control!.unsafe("UPDATE public.utxo_signed_inputs SET released_at=now() WHERE txid=$1", [id])).rejects.toThrow(/permission denied/);
    await expect(control!.unsafe("INSERT INTO public.utxo_signed_inputs(chain,prev_txid,vout,txid) VALUES('txc',$1,0,$2)", ["d".repeat(64), id])).rejects.toThrow(/permission denied/);
    expect((await record(control!, raw))[0]!.ok).toBe(true);
    await control!.unsafe("RESET ROLE");
  });

  test("SI3: only a non-party admin with a permanent reason releases held coins, once, and the bytes stay refused", async () => {
    const c1 = coin(), c2 = coin(), raw = rawTx([c1, c2], 50), id = btcSignedEvidence(raw).txid;
    await record(control!, raw);
    await expect(releaseHeld(control!, id, MEMBER, "dust", [])).rejects.toThrow(/Only an admin/);
    await expect(releaseHeld(control!, id, CLOSED, "dust", [])).rejects.toThrow(/Only an admin/);
    await expect(releaseHeld(control!, id, ADMIN, "dust", [MEMBER, ADMIN])).rejects.toThrow(/their own pocket/);
    for (const r of ["missing-inputs", "txn-mempool-conflict", "bad-txns-inputs-missingorspent", "insufficient fee", "dust; anything", ""]) {
      await expect(releaseHeld(control!, id, ADMIN, r, [MEMBER])).rejects.toThrow(/Not a permanent refusal/);
    }
    await expect(releaseHeld(control!, id, ADMIN, "dust", [MEMBER], "ltc")).rejects.toThrow(/needs a Seeds node/);
    await expect(releaseHeld(control!, "f".repeat(64), ADMIN, "dust", [MEMBER])).rejects.toThrow(/Unknown signed payment/);
    expect(await live(id)).toBe(2);
    expect((await releaseHeld(control!, id, ADMIN, "dust", [MEMBER]))[0]!.o).toBe("released");
    expect(await live(id)).toBe(0);
    const row = (await control!.unsafe("SELECT dead_reason, dead_at IS NOT NULL AS dead FROM public.utxo_signed_transactions WHERE txid=$1", [id]))[0]!;
    expect(row.dead).toBe(true);
    expect(row.dead_reason).toBe(`released:${ADMIN}:dust`);
    // Closed for good: the same bytes are refused, a second release changes nothing, the coins can be used by a fresh payment.
    await expect(record(control!, raw)).rejects.toThrow(/can never confirm/);
    expect((await releaseHeld(control!, id, ADMIN, "min relay fee not met", [MEMBER]))[0]!.o).toBe("dead");
    expect((await control!.unsafe("SELECT dead_reason FROM public.utxo_signed_transactions WHERE txid=$1", [id]))[0]!.dead_reason).toBe(`released:${ADMIN}:dust`);
    expect((await record(control!, rawTx([c1, c2], 51)))[0]!.ok).toBe(true);
  });

  test("SI3: a confirmed payment is never released, and browsers cannot call the rule", async () => {
    const raw = rawTx([coin()], 60), id = btcSignedEvidence(raw).txid;
    await record(control!, raw);
    await control!.unsafe("SELECT public.settle_utxo_signed_tx('txc',$1,'confirmed')", [id]);
    await expect(releaseHeld(control!, id, ADMIN, "dust", [])).rejects.toThrow(/confirmed/);
    const open = rawTx([coin()], 61), oid = btcSignedEvidence(open).txid;
    await record(control!, open);
    for (const role of ["anon", "authenticated"]) {
      await control!.unsafe(`SET ROLE ${role}`);
      await expect(releaseHeld(control!, oid, ADMIN, "dust", [])).rejects.toThrow(/permission denied/);
      await control!.unsafe("RESET ROLE");
    }
    expect(await live(oid)).toBe(1);
  });
});
