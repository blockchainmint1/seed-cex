import { expect, test } from "bun:test";

// Runs only with the managed database connection. No bridge calls, approvals or
// chain sends: cancelled test rows live inside a transaction that is rolled back.
test.skipIf(!process.env["PGHOST"])("database refuses a second linked first step, including cancelled children", () => {
  const sql = `
    BEGIN;
    SET LOCAL statement_timeout = '10s';
    SET LOCAL lock_timeout = '3s';
    DO $check$
    DECLARE
      template public.dex_swaps%ROWTYPE;
      parent uuid := gen_random_uuid();
      hit text;
    BEGIN
      SELECT * INTO template FROM public.dex_swaps LIMIT 1;
      IF NOT FOUND THEN RAISE EXCEPTION 'This test needs an existing swap row template'; END IF;
      -- Never reuse a real transaction identifier or approval in test rows.
      template.swap_txid := NULL;
      template.reset_txid := NULL;
      template.approve_txid := NULL;
      template.approval_id := NULL;
      template.tsd_route_id := NULL;
      template.two_step_id := NULL;
      INSERT INTO public.dex_swaps
        SELECT (jsonb_populate_record(template, jsonb_build_object('id', gen_random_uuid(), 'wrapped_chain_id', parent, 'status', 'cancelled'))).*;
      BEGIN
        INSERT INTO public.dex_swaps
          SELECT (jsonb_populate_record(template, jsonb_build_object('id', gen_random_uuid(), 'wrapped_chain_id', parent, 'status', 'cancelled'))).*;
        RAISE EXCEPTION 'A second child was incorrectly allowed';
      EXCEPTION WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS hit = CONSTRAINT_NAME;
        IF hit <> 'dex_swaps_wrapped_chain_unique' THEN RAISE EXCEPTION 'Unexpected constraint: %', hit; END IF;
      END;
      -- Different parents and ordinary unlinked swaps must remain possible.
      INSERT INTO public.dex_swaps
        SELECT (jsonb_populate_record(template, jsonb_build_object('id', gen_random_uuid(), 'wrapped_chain_id', gen_random_uuid(), 'status', 'cancelled'))).*;
      INSERT INTO public.dex_swaps
        SELECT (jsonb_populate_record(template, jsonb_build_object('id', gen_random_uuid(), 'wrapped_chain_id', NULL, 'status', 'cancelled'))).*;
      INSERT INTO public.dex_swaps
        SELECT (jsonb_populate_record(template, jsonb_build_object('id', gen_random_uuid(), 'wrapped_chain_id', NULL, 'status', 'cancelled'))).*;
    END $check$;
    ROLLBACK;
  `;
  const result = Bun.spawnSync(["psql", "-X", "-v", "ON_ERROR_STOP=1", "-q"], { stdin: Buffer.from(sql), stdout: "pipe", stderr: "pipe" });
  expect(result.stderr.toString()).toBe("");
  expect(result.exitCode).toBe(0);
});