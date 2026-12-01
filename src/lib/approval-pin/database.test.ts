import { expect, test } from "bun:test";

test.skipIf(!process.env["PGHOST"])("private PIN storage, serialized revision changes, append-only events and change cap (rollback only)", () => {
  const sql = `
    BEGIN;
    SET LOCAL statement_timeout = '10s';
    SET LOCAL lock_timeout = '3s';
    DO $check$
    DECLARE
      member uuid;
      result integer;
      count_events integer;
      refused boolean;
    BEGIN
      IF has_table_privilege('anon', 'public.approval_pins', 'SELECT')
         OR has_table_privilege('authenticated', 'public.approval_pins', 'SELECT')
         OR has_table_privilege('authenticated', 'public.approval_pins', 'INSERT,UPDATE,DELETE')
         OR has_table_privilege('authenticated', 'public.approval_pin_events', 'SELECT,INSERT,UPDATE,DELETE')
         OR has_function_privilege('authenticated', 'public.set_approval_pin(uuid,integer,text,text,text)', 'EXECUTE')
         OR has_function_privilege('anon', 'public.set_approval_pin(uuid,integer,text,text,text)', 'EXECUTE') THEN
        RAISE EXCEPTION 'PIN storage or writer is exposed';
      END IF;
      IF NOT has_function_privilege('service_role', 'public.set_approval_pin(uuid,integer,text,text,text)', 'EXECUTE') THEN
        RAISE EXCEPTION 'Protected writer unavailable';
      END IF;
      SELECT p.id INTO member FROM public.profiles p
      WHERE NOT EXISTS (SELECT 1 FROM public.approval_pins x WHERE x.user_id = p.id) LIMIT 1;
      IF member IS NULL THEN RAISE EXCEPTION 'Requires an unused profile for rollback-only assertions'; END IF;
      result := public.set_approval_pin(member, 0, repeat('ab',32), repeat('cd',32), 'pbkdf2-sha256-hmac-v1');
      IF result <> 1 THEN RAISE EXCEPTION 'Wrong first revision'; END IF;
      refused := false;
      BEGIN
        PERFORM public.set_approval_pin(member, 0, repeat('ef',32), repeat('12',32), 'pbkdf2-sha256-hmac-v1');
      EXCEPTION WHEN OTHERS THEN
        IF SQLERRM <> 'PIN revision changed' THEN RAISE; END IF;
        refused := true;
      END;
      IF NOT refused THEN RAISE EXCEPTION 'Concurrent/stale first enrollment allowed'; END IF;
      result := public.set_approval_pin(member, 1, repeat('ef',32), repeat('12',32), 'pbkdf2-sha256-hmac-v1');
      SELECT count(*) INTO count_events FROM public.approval_pin_events WHERE user_id = member;
      IF result <> 2 OR count_events <> 2 THEN RAISE EXCEPTION 'CAS change/history failed'; END IF;
      refused := false;
      BEGIN
        UPDATE public.approval_pin_events SET action = 'created' WHERE user_id = member AND revision = 2;
      EXCEPTION WHEN OTHERS THEN
        IF SQLERRM <> 'PIN history is permanent' THEN RAISE; END IF;
        refused := true;
      END;
      IF NOT refused THEN RAISE EXCEPTION 'History edit allowed'; END IF;
      refused := false;
      BEGIN
        DELETE FROM public.approval_pin_events WHERE user_id = member;
      EXCEPTION WHEN OTHERS THEN
        IF SQLERRM <> 'PIN history is permanent' THEN RAISE; END IF;
        refused := true;
      END;
      IF NOT refused THEN RAISE EXCEPTION 'History deletion allowed'; END IF;
      FOR i IN 2..5 LOOP
        PERFORM public.set_approval_pin(member, i, repeat('ab',32), repeat('cd',32), 'pbkdf2-sha256-hmac-v1');
      END LOOP;
      refused := false;
      BEGIN
        PERFORM public.set_approval_pin(member, 6, repeat('ab',32), repeat('cd',32), 'pbkdf2-sha256-hmac-v1');
      EXCEPTION WHEN OTHERS THEN
        IF SQLERRM <> 'Too many PIN changes' THEN RAISE; END IF;
        refused := true;
      END;
      IF NOT refused THEN RAISE EXCEPTION 'Seventh change in an hour allowed'; END IF;
    END $check$;
    ROLLBACK;
  `;
  const r = Bun.spawnSync(["psql", "-X", "-v", "ON_ERROR_STOP=1", "-q"], { stdin: Buffer.from(sql), stdout: "pipe", stderr: "pipe" });
  expect(r.stderr.toString()).toBe("");
  expect(r.exitCode).toBe(0);
});