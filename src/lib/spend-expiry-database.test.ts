import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import postgres from "postgres";

// Disposable local PostgreSQL only. Never the Cloud connection or member rows.
// Installs the wallet-link guard exactly as migration 0270 defines it and checks the spending-access rules it enforces.
const url = process.env["TP1_LOCAL_TEST_URL"];
if (url && !url.startsWith("postgres://nobody@127.0.0.1:55432/mirror_test")) throw new Error("Spend-expiry tests require the isolated mirror_test database");
const suite = url ? describe : describe.skip;
const sql = url ? postgres(url, { max: 1, onnotice: () => {} }) : null;

const LINK = "44444444-4444-4444-4444-444444444444";
const USER = "22222222-2222-2222-2222-222222222222";

async function fresh(over: string = "") {
  await sql!.unsafe(`TRUNCATE spend_expiry_links`);
  await sql!.unsafe(`INSERT INTO spend_expiry_links (id, user_id, mode, account, paths, identity_address, xpubs, key_ciphertext) VALUES ('${LINK}', '${USER}', 'access', 1106, '[]', 'Tid', '{}', 'kms1.sealed')`);
  if (over) await sql!.unsafe(`SET session_replication_role = replica; UPDATE spend_expiry_links SET ${over}; SET session_replication_role = DEFAULT;`);
}
const fails = async (q: string, msg: RegExp) => { await expect(sql!.unsafe(q)).rejects.toThrow(msg); };

suite("wallet-link guard: spending-access expiry (migration 0270)", () => {
  beforeAll(async () => {
    const src = readFileSync("drizzle/migrations/0270_link_spend_access_expiry.sql", "utf8");
    const fn = src.match(/CREATE OR REPLACE FUNCTION public\.hme_links_keep_history\(\)[\s\S]*?\$function\$;/);
    if (!fn) throw new Error("Missing guard function in migration 0270");
    await sql!.unsafe(`
      DROP TABLE IF EXISTS spend_expiry_links;
      CREATE TABLE spend_expiry_links (
        id uuid PRIMARY KEY, user_id uuid NOT NULL, mode text NOT NULL, account integer NOT NULL, paths jsonb NOT NULL,
        identity_address text NOT NULL, xpubs jsonb NOT NULL, key_ciphertext text, status text NOT NULL DEFAULT 'active',
        revoked_at timestamptz, revoked_by text, created_at timestamptz NOT NULL DEFAULT now(), source text NOT NULL DEFAULT 'hme_wallet',
        key_kind text, vault_fingerprint text, spend_expires_at timestamptz, spend_expired_at timestamptz, spend_expiry_alerted_at timestamptz);
    `);
    await sql!.unsafe(fn[0]);
    await sql!.unsafe(`CREATE TRIGGER spend_expiry_links_guard BEFORE UPDATE OR DELETE ON spend_expiry_links FOR EACH ROW EXECUTE FUNCTION public.hme_links_keep_history()`);
  });
  afterAll(async () => { await sql!.unsafe("DROP TABLE IF EXISTS spend_expiry_links"); await sql!.end(); });

  test("a live link with its key can be scheduled, moved and set back to never", async () => {
    await fresh();
    await sql!.unsafe(`UPDATE spend_expiry_links SET spend_expires_at = now() + interval '7 days'`);
    await sql!.unsafe(`UPDATE spend_expiry_links SET spend_expires_at = spend_expires_at + interval '30 days', spend_expiry_alerted_at = NULL`);
    await sql!.unsafe(`UPDATE spend_expiry_links SET spend_expires_at = NULL`);
    expect((await sql!.unsafe(`SELECT spend_expires_at FROM spend_expiry_links`))[0]!["spend_expires_at"]).toBeNull();
  });

  test("no end date more than a year ahead", async () => {
    await fresh();
    await fails(`UPDATE spend_expiry_links SET spend_expires_at = now() + interval '400 days'`, /at most a year/);
  });

  test("access cannot be ended before the chosen time, or with no chosen time", async () => {
    await fresh();
    await fails(`UPDATE spend_expiry_links SET key_ciphertext = NULL, spend_expired_at = now()`, /before its chosen time/);
    await sql!.unsafe(`UPDATE spend_expiry_links SET spend_expires_at = now() + interval '1 day'`);
    await fails(`UPDATE spend_expiry_links SET key_ciphertext = NULL, spend_expired_at = now()`, /before its chosen time/);
  });

  test("ending erases the key; the link stays active as view-only", async () => {
    await fresh(`spend_expires_at = now() - interval '1 minute'`);
    await fails(`UPDATE spend_expiry_links SET spend_expired_at = now()`, /only end by erasing the key/);
    await sql!.unsafe(`UPDATE spend_expiry_links SET key_ciphertext = NULL, spend_expired_at = now()`);
    const [row] = await sql!.unsafe(`SELECT status, key_ciphertext, spend_expired_at FROM spend_expiry_links`);
    expect(row!["status"]).toBe("active");
    expect(row!["key_ciphertext"]).toBeNull();
    expect(row!["spend_expired_at"]).not.toBeNull();
  });

  test("after it ended: no extension, no un-ending, no key coming back", async () => {
    await fresh(`spend_expires_at = now() - interval '1 minute'`);
    await sql!.unsafe(`UPDATE spend_expiry_links SET key_ciphertext = NULL, spend_expired_at = now()`);
    await fails(`UPDATE spend_expiry_links SET spend_expires_at = now() + interval '7 days'`, /Only a live link with its key/);
    await fails(`UPDATE spend_expiry_links SET spend_expired_at = NULL`, /stays ended/);
    await fails(`UPDATE spend_expiry_links SET key_ciphertext = 'kms1.again'`, /only be erased/);
    // The member's way back is a fresh link, which retires this one.
    await sql!.unsafe(`UPDATE spend_expiry_links SET status = 'revoked', revoked_at = now(), revoked_by = 'replaced'`);
  });

  test("a revoked link can't be scheduled", async () => {
    await fresh();
    await sql!.unsafe(`UPDATE spend_expiry_links SET status = 'revoked', revoked_at = now(), revoked_by = 'seeds', key_ciphertext = NULL`);
    await fails(`UPDATE spend_expiry_links SET spend_expires_at = now() + interval '7 days'`, /Only a live link with its key/);
  });

  test("an extension only lands on the end date it was issued for", async () => {
    await fresh(`spend_expires_at = '2026-12-25T15:00:00Z'`);
    const first = await sql!.unsafe(`UPDATE spend_expiry_links SET spend_expires_at = '2027-01-01T15:00:00Z' WHERE spend_expires_at = '2026-12-25T15:00:00Z' RETURNING id`);
    const second = await sql!.unsafe(`UPDATE spend_expiry_links SET spend_expires_at = '2027-01-01T15:00:00Z' WHERE spend_expires_at = '2026-12-25T15:00:00Z' RETURNING id`);
    expect(first.length).toBe(1);
    expect(second.length).toBe(0);
  });

  test("an ordinary revoke with an end date set still works", async () => {
    await fresh(`spend_expires_at = now() + interval '3 days'`);
    await sql!.unsafe(`UPDATE spend_expiry_links SET status = 'revoked', revoked_at = now(), revoked_by = 'seeds', key_ciphertext = NULL`);
    expect((await sql!.unsafe(`SELECT status FROM spend_expiry_links`))[0]!["status"]).toBe("revoked");
  });
});
