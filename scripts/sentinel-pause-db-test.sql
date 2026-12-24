-- Database checks for migration 0284 (HME Sentinel notices and trading pause).
-- Run only against a throwaway local PostgreSQL, never a Seeds database: it creates roles and a
-- stand-in user_roles table. From the repository root:
--   psql -d <empty throwaway database> -v migration=drizzle/migrations/0284_sentinel_notices_and_pause.sql -f scripts/sentinel-pause-db-test.sql
-- Every check prints PASS; the first failure stops the run.
\set ON_ERROR_STOP on
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE TYPE public.app_role AS ENUM ('admin','user');
CREATE TABLE public.user_roles (user_id uuid, role public.app_role);
INSERT INTO public.user_roles VALUES ('00000000-0000-0000-0000-0000000000aa','admin'), ('00000000-0000-0000-0000-0000000000bb','user');
\i :migration
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE FUNCTION pg_temp.expect(label text, got text, want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'FAIL %: got %, want %', label, got, want; END IF; RAISE NOTICE 'PASS %', label; END $$;
CREATE FUNCTION pg_temp.refused(label text, stmt text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS % (%)', label, SQLERRM; RETURN; END;
  RAISE EXCEPTION 'FAIL %: was allowed', label;
END $$;

SELECT pg_temp.expect('1 trading open at first', (SELECT count(*)::text FROM sentinel_open_pauses()), '0');
SELECT pg_temp.expect('2 first sever delivery relays', record_sentinel_notice('arn:aws:sns:us-east-1:111122223333:demo','seeds','abc123','sentinel.sever','{"a":1}'), 'relay');
SELECT pg_temp.expect('3 trading paused by it', (SELECT count(*)::text FROM sentinel_open_pauses()), '1');
SELECT pg_temp.expect('4 repeat while sending is busy', record_sentinel_notice('arn:aws:sns:us-east-1:111122223333:demo','seeds','abc123','sentinel.sever','{"a":1}'), 'busy');
SELECT pg_temp.expect('5 still one pause', (SELECT count(*)::text FROM sentinel_open_pauses()), '1');
UPDATE sentinel_notices SET relay_claimed_until = now() - interval '1 second';
SELECT pg_temp.expect('6 sender died: after the lease another delivery relays', record_sentinel_notice('arn:aws:sns:us-east-1:111122223333:demo','seeds','abc123','sentinel.sever','{"a":1}'), 'relay');
SELECT mark_sentinel_notice_relayed('arn:aws:sns:us-east-1:111122223333:demo','seeds','abc123','sentinel.sever');
SELECT pg_temp.expect('7 repeat after sending is done', record_sentinel_notice('arn:aws:sns:us-east-1:111122223333:demo','seeds','abc123','sentinel.sever','{"different":"body"}'), 'done');
SELECT pg_temp.expect('8 first notice body kept, deliveries counted', (SELECT notice::text || ' ' || deliveries FROM sentinel_notices WHERE notice_type='sentinel.sever'), '{"a": 1} 4');
SELECT pg_temp.expect('9 destroy for the same cutoff is its own notice', record_sentinel_notice('arn:aws:sns:us-east-1:111122223333:demo','seeds','abc123','sentinel.destroy','{}'), 'relay');
SELECT pg_temp.expect('10 two pauses open', (SELECT count(*)::text FROM sentinel_open_pauses()), '2');
SELECT pg_temp.refused('11 a non-admin cannot lift', $q$SELECT lift_sentinel_pauses('00000000-0000-0000-0000-0000000000bb','keys are back and tested')$q$);
SELECT pg_temp.refused('12 nobody cannot lift', $q$SELECT lift_sentinel_pauses(NULL,'keys are back and tested')$q$);
SELECT pg_temp.refused('13 a lift needs a reason', $q$SELECT lift_sentinel_pauses('00000000-0000-0000-0000-0000000000aa','ok')$q$);
SELECT pg_temp.expect('14 refused lifts changed nothing', (SELECT count(*)::text FROM sentinel_open_pauses()), '2');
SELECT pg_temp.expect('15 admin lifts both', lift_sentinel_pauses('00000000-0000-0000-0000-0000000000aa','  keys are back and tested  ')::text, '2');
SELECT pg_temp.expect('16 trading open again', (SELECT count(*)::text FROM sentinel_open_pauses()), '0');
SELECT pg_temp.expect('17a a late repeat of the old sever is done', record_sentinel_notice('arn:aws:sns:us-east-1:111122223333:demo','seeds','abc123','sentinel.sever','{}'), 'done');
SELECT pg_temp.expect('17b and does not pause again', (SELECT count(*)::text FROM sentinel_open_pauses()), '0');
SELECT pg_temp.expect('18a a new cutoff relays', record_sentinel_notice('arn:aws:sns:us-east-1:111122223333:demo','seeds','def456','sentinel.sever','{}'), 'relay');
SELECT pg_temp.expect('18b and pauses again', (SELECT count(*)::text FROM sentinel_open_pauses()), '1');
SELECT pg_temp.expect('18c destroy arriving before its sever is recorded and pauses', record_sentinel_notice('arn:aws:sns:us-east-1:111122223333:demo','seeds','fade02','sentinel.destroy','{}'), 'relay');
SELECT pg_temp.expect('18d the sever arriving afterwards is still its own notice', record_sentinel_notice('arn:aws:sns:us-east-1:111122223333:demo','seeds','fade02','sentinel.sever','{}'), 'relay');
SELECT pg_temp.expect('18e three pauses open', (SELECT count(*)::text FROM sentinel_open_pauses()), '3');
SELECT pg_temp.expect('18f the same cutoff id from another topic is a different notice', record_sentinel_notice('arn:aws:sns:us-east-1:111122223333:other','seeds','abc123','sentinel.sever','{}'), 'relay');
SELECT pg_temp.refused('18g a source that is not a topic ARN is refused', $q$SELECT record_sentinel_notice('demo','seeds','abc999','sentinel.sever','{}')$q$);
SELECT pg_temp.refused('19 another application is refused', $q$SELECT record_sentinel_notice('arn:aws:sns:us-east-1:111122223333:demo','other','abc123','sentinel.sever','{}')$q$);
SELECT pg_temp.refused('20 an unknown notice type is refused', $q$SELECT record_sentinel_notice('arn:aws:sns:us-east-1:111122223333:demo','seeds','abc123','sentinel.standdown','{}')$q$);
SELECT pg_temp.refused('21 a malformed id is refused', $q$SELECT record_sentinel_notice('arn:aws:sns:us-east-1:111122223333:demo','seeds','ABC;drop','sentinel.sever','{}')$q$);
SELECT pg_temp.refused('22 notices cannot be deleted', $q$DELETE FROM sentinel_notices$q$);
SELECT pg_temp.refused('23 a notice body cannot be changed', $q$UPDATE sentinel_notices SET notice='{}' WHERE incident_id='abc123'$q$);
SELECT pg_temp.refused('24 a relayed notice cannot be un-relayed', $q$UPDATE sentinel_notices SET relayed_at=NULL WHERE incident_id='abc123' AND notice_type='sentinel.sever'$q$);
SELECT pg_temp.refused('25 pauses cannot be deleted', $q$DELETE FROM sentinel_trading_pauses$q$);
SELECT pg_temp.refused('26 a lifted pause cannot be reopened or edited', $q$UPDATE sentinel_trading_pauses SET lifted_at=NULL, lifted_by=NULL, lift_note=NULL WHERE incident_id='abc123'$q$);
SELECT pg_temp.refused('27 a pause cannot be lifted by a bare update without a reason', $q$UPDATE sentinel_trading_pauses SET lifted_at=now(), lifted_by='00000000-0000-0000-0000-0000000000aa' WHERE incident_id='def456'$q$);
SET ROLE authenticated;
SELECT pg_temp.refused('28 a signed-in browser cannot read notices', $q$SELECT * FROM public.sentinel_notices$q$);
SELECT pg_temp.refused('29 a signed-in browser cannot read pauses', $q$SELECT * FROM public.sentinel_trading_pauses$q$);
SELECT pg_temp.refused('30 a signed-in browser cannot record a notice', $q$SELECT public.record_sentinel_notice('arn:aws:sns:us-east-1:111122223333:demo','seeds','aaa111','sentinel.sever','{}')$q$);
SELECT pg_temp.refused('31 a signed-in browser cannot lift', $q$SELECT public.lift_sentinel_pauses('00000000-0000-0000-0000-0000000000aa','keys are back and tested')$q$);
SELECT pg_temp.refused('32 a signed-in browser cannot read the pause list', $q$SELECT * FROM public.sentinel_open_pauses()$q$);
SET ROLE anon;
SELECT pg_temp.refused('33 a visitor cannot record a notice', $q$SELECT public.record_sentinel_notice('arn:aws:sns:us-east-1:111122223333:demo','seeds','aaa111','sentinel.sever','{}')$q$);
SET ROLE service_role;
SELECT pg_temp.expect('34 the server role can read the pause list', (SELECT count(*)::text FROM public.sentinel_open_pauses()), '4');
RESET ROLE;
