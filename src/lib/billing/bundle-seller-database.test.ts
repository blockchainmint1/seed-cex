import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import postgres from "postgres";

// Disposable local database only; never the app's Cloud database or member records.
const url = process.env["BUNDLE_LOCAL_TEST_URL"];
if (url && url !== "postgres://nobody@127.0.0.1:55432/seedsbundle_test") throw new Error("Bundle tests require the isolated local database");
const suite = url ? describe : describe.skip;
const sql = url ? postgres(url, { max: 4, onnotice: () => {} }) : null;
const SELLER = "11111111-1111-4111-8111-111111111111";
const ADMIN = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const request = async (user = SELLER) => (await sql!.unsafe(`SELECT public.request_p2p_bundle_seller('${user}') AS result`))[0]!.result as string;
const review = async (action: string, note: string | null = null, actor = ADMIN) => (await sql!.unsafe(`SELECT public.review_p2p_bundle_seller('${actor}', '${SELLER}', '${action}', ${note === null ? "NULL" : `'${note}'`}) AS result`))[0]!.result as string;
const status = async () => (await sql!.unsafe(`SELECT status FROM public.p2p_bundle_sellers WHERE user_id = '${SELLER}'`))[0]?.status as string | undefined;

suite("P2P bundle seller installed database rules", () => {
  beforeAll(async () => {
    await sql!.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role");
    await sql!.unsafe("CREATE TYPE public.app_role AS ENUM ('admin','beta'); CREATE TABLE public.profiles (id uuid PRIMARY KEY, closed_at timestamptz); CREATE TABLE public.p2p_profiles (user_id uuid PRIMARY KEY, handle text); CREATE TABLE public.user_roles (user_id uuid, role public.app_role)");
    await sql!.unsafe(readFileSync("drizzle/migrations/0256_p2p_bundle_seller_approvals.sql", "utf8"));
    await sql!.unsafe(`INSERT INTO public.profiles(id) VALUES ('${SELLER}'), ('${ADMIN}'), ('${OTHER}'); INSERT INTO public.p2p_profiles VALUES ('${SELLER}', 'seller'); INSERT INTO public.user_roles VALUES ('${ADMIN}', 'admin')`);
  });
  beforeEach(async () => { await sql!.unsafe("TRUNCATE public.p2p_bundle_sellers, public.p2p_bundle_seller_events"); });
  afterAll(async () => { await sql?.end(); });

  test("a trader needs a P2P profile before applying", async () => {
    expect(await request(OTHER)).toBe("no_profile");
    expect(await status()).toBeUndefined();
  });

  test("repeat applications do not duplicate requests", async () => {
    expect(await request()).toBe("requested");
    expect(await request()).toBe("requested");
    expect(await sql!.unsafe("SELECT count(*)::int AS n FROM public.p2p_bundle_seller_events")).toEqual([{ n: 1 }]);
  });

  test("only an admin can approve and approval is logged", async () => {
    await request();
    expect(await review("approve", null, OTHER)).toBe("not_admin");
    expect(await status()).toBe("requested");
    expect(await review("approve")).toBe("approved");
    expect(await status()).toBe("approved");
    expect((await sql!.unsafe("SELECT action, actor_id FROM public.p2p_bundle_seller_events ORDER BY created_at"))[1]).toMatchObject({ action: "approved", actor_id: ADMIN });
  });

  test("pausing and declining require a reason; a declined seller can reapply", async () => {
    await request();
    expect(await review("pause", "")).toBe("note_required");
    expect(await review("decline", "Need more history")).toBe("declined");
    expect(await request()).toBe("requested");
    expect(await review("approve")).toBe("approved");
    expect(await review("pause", "Funding check failed")).toBe("paused");
    expect((await sql!.unsafe("SELECT admin_note FROM public.p2p_bundle_sellers"))[0]!.admin_note).toBe("Funding check failed");
  });

  test("history cannot be edited or deleted", async () => {
    await request();
    await expect(sql!.unsafe("UPDATE public.p2p_bundle_seller_events SET note = 'changed'")).rejects.toThrow("append-only");
    await expect(sql!.unsafe("DELETE FROM public.p2p_bundle_seller_events")).rejects.toThrow("append-only");
  });

  test("visitors and ordinary members cannot read, write or call approval functions", async () => {
    await request();
    for (const role of ["anon", "authenticated"]) {
      for (const statement of [
        "SELECT * FROM public.p2p_bundle_sellers", "SELECT * FROM public.p2p_bundle_seller_events",
        `INSERT INTO public.p2p_bundle_sellers(user_id) VALUES ('${OTHER}')`,
        `SELECT public.request_p2p_bundle_seller('${OTHER}')`,
        `SELECT public.review_p2p_bundle_seller('${OTHER}', '${SELLER}', 'approve', NULL)`,
      ]) {
        await expect(sql!.begin(async (tx) => { await tx.unsafe(`SET LOCAL ROLE ${role}`); await tx.unsafe(statement); })).rejects.toThrow();
      }
    }
  });
});
