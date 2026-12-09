import { describe, expect, test } from "bun:test";

// Live read-only regression checks. Never print credentials or response rows.
const url = process.env['SUPABASE_URL'];
const key = process.env['SUPABASE_PUBLISHABLE_KEY'];
const enabled = !!url && !!key;

describe.skipIf(!process.env['PGHOST'])("member row isolation (database policy)", () => {
  test("orders are own-only and trades require either participant", async () => {
    const query = "select tablename, roles::text, qual from pg_policies where schemaname='public' and policyname in ('orders_member_own_read','trades_member_own_read') order by tablename";
    const proc = Bun.spawn(["psql", "-X", "-v", "ON_ERROR_STOP=1", "-At", "-c", query], { stdout: "pipe", stderr: "pipe" });
    const text = await new Response(proc.stdout).text();
    expect(await proc.exited).toBe(0);
    const rows = text.trim().split("\n");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toBe("orders|{authenticated}|(( SELECT auth.uid() AS uid) = user_id)");
    expect(rows[1]).toBe("trades|{authenticated}|((( SELECT auth.uid() AS uid) = maker_id) OR (( SELECT auth.uid() AS uid) = taker_id))");
  });
});

async function read(table: string, query: string): Promise<Response> {
  if (!url || !key) throw new Error("Public-read tests need the managed database environment.");
  return fetch(`${url}/rest/v1/${table}?${query}`, { headers: { apikey: key } });
}

describe.skipIf(!enabled)("public database privacy (live read-only)", () => {
  test("PR1: saved payment instructions and quick replies are refused", async () => {
    for (const column of ["payment_details", "quick_replies"]) {
      const res = await read("p2p_profiles", `select=${column}&limit=1`);
      expect(res.status).toBe(401);
      expect((await res.json()).code).toBe("42501");
    }
    expect((await read("p2p_profiles", "select=user_id,handle,bio,country,away&limit=1")).status).toBe(200);
  });
  test("PR1b: a listing's verified pocket balance is refused", async () => {
    for (const column of ["verified_balance", "verified_at"]) {
      const res = await read("p2p_offers", `select=${column}&limit=1`);
      expect(res.status).toBe(401);
      expect((await res.json()).code).toBe("42501");
    }
    expect((await read("p2p_offers", "select=id,asset,price,min_fiat,max_fiat&limit=1")).status).toBe(200);
  });
  test("PR2: order owner and cancellation reason are refused", async () => {
    for (const column of ["user_id", "cancel_reason"]) {
      const res = await read("orders", `select=${column}&limit=1`);
      expect(res.status).toBe(401);
      expect((await res.json()).code).toBe("42501");
    }
    expect((await read("orders", "select=side,price,amount,filled&pair=eq.ISK_TSD&status=in.(open,partial)")).status).toBe(200);
  });
  test("PR3: trade participants are refused; public tape still works", async () => {
    for (const column of ["maker_id", "taker_id"]) {
      const res = await read("trades", `select=${column}&limit=1`);
      expect(res.status).toBe(401);
      expect((await res.json()).code).toBe("42501");
    }
    expect((await read("trades", "select=id,side,price,amount,created_at&status=not.in.(timed_out,refunded)&first_sent_at=not.is.null&order=created_at.desc&limit=1")).status).toBe(200);
  });
  test("wildcard reads cannot bypass restricted column grants", async () => {
    for (const table of ["p2p_profiles", "orders", "trades"]) expect((await read(table, "select=*&limit=1")).status).toBe(401);
  });
  test("public listing prices and custody totals remain accessible", async () => {
    expect((await read("listing_prices", "select=package,price_usd&limit=1")).status).toBe(200);
    expect((await read("custody_attestations", "select=taken_at,keys_held,keys_wiped&limit=1")).status).toBe(200);
  });
});
describe.skipIf(!process.env['PGHOST'])("browser roles cannot write server-owned tables (SW1–SW3)", () => {
  test("no insert/update/delete for anon or authenticated on wallets, api_keys, trade_events", async () => {
    const query = "select count(*) from unnest(array['wallets','api_keys','trade_events']) t, unnest(array['anon','authenticated']) r, unnest(array['INSERT','UPDATE','DELETE']) p where has_table_privilege(r, 'public.'||t, p)";
    const proc = Bun.spawn(["psql", "-X", "-v", "ON_ERROR_STOP=1", "-At", "-c", query], { stdout: "pipe", stderr: "pipe" });
    const text = await new Response(proc.stdout).text();
    expect(await proc.exited).toBe(0);
    expect(text.trim()).toBe("0");
  });
});

describe.skipIf(!process.env['PGHOST'])("internal issue-note privacy (AI1)", () => {
  async function query(sql: string): Promise<string> {
    const proc = Bun.spawn(["psql", "-X", "-v", "ON_ERROR_STOP=1", "-At", "-c", sql], { stdout: "pipe", stderr: "pipe" });
    const text = await new Response(proc.stdout).text();
    expect(await proc.exited).toBe(0);
    return text.trim();
  }

  test("members cannot read admin_issue_note, including alongside other permissive policies", async () => {
    const policy = await query("select permissive || '|' || roles::text || '|' || cmd || '|' || qual from pg_policies where schemaname='public' and tablename='trade_events' and policyname='trade_events_hide_internal_notes'");
    expect(policy).toBe("RESTRICTIVE|{authenticated}|SELECT|(event <> 'admin_issue_note'::text)");
    const expression = await query("select qual from pg_policies where schemaname='public' and tablename='trade_events' and policyname='trade_events_hide_internal_notes'");
    expect(await query(`select (${expression}) from (values ('admin_issue_note'::text)) as trade_events(event)`)).toBe("f");
  }, 30_000);

  test("normal trade events retain the participant rule and protected admin reads retain access", async () => {
    const expression = await query("select qual from pg_policies where schemaname='public' and tablename='trade_events' and policyname='trade_events_hide_internal_notes'");
    expect(expression).toBe("(event <> 'admin_issue_note'::text)");
    expect(await query(`select (${expression}) from (values ('settle_started'::text), ('settle_failed'::text)) as trade_events(event)`)).toBe("t\nt");
    const participant = await query("select roles::text || '|' || permissive || '|' || qual from pg_policies where schemaname='public' and tablename='trade_events' and policyname='trade_events_participant_read'");
    expect(participant).toContain("{authenticated}|PERMISSIVE|");
    expect(participant).toContain("t.maker_id = auth.uid()");
    expect(participant).toContain("t.taker_id = auth.uid()");
    expect(participant).toContain("r.role = 'arbitrator'::app_role");
    expect(await query("select has_table_privilege('service_role', 'public.trade_events', 'SELECT') and rolbypassrls from pg_roles where rolname='service_role'")).toBe("t");
    expect(await query("select relrowsecurity from pg_class where oid='public.trade_events'::regclass")).toBe("t");
  }, 30_000);
});
