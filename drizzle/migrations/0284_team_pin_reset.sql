-- Team reset of Seeds PINs (server move, Dec 25 2026).
-- Stored PINs could no longer be checked after the move, so the team wipes them and members set new ones.
-- A plain DELETE on approval_pins would have locked those members out of PIN setup for good: their next
-- PIN would be written at revision 1 again, which the permanent history refuses (one created/changed
-- event per member and revision). This migration adds a logged reset and lets numbering continue.

ALTER TABLE public.approval_pin_events DROP CONSTRAINT approval_pin_events_action_check;
ALTER TABLE public.approval_pin_events ADD CONSTRAINT approval_pin_events_action_check
  CHECK (action IN ('created','changed','locked','method_changed','reset_held','reset_cancelled','reset_applied','reset_stale','reset_by_team'));

-- Same checks as before (0138). Only the numbering changes: a first PIN after a team reset takes the
-- member's next unused revision instead of 1.
CREATE OR REPLACE FUNCTION public.set_approval_pin(_user_id uuid, _expected_revision integer, _salt text, _hash text, _scheme text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE current_revision integer; next_revision integer;
BEGIN
  IF _user_id IS NULL OR _expected_revision IS NULL OR _expected_revision < 0
     OR _salt IS NULL OR _salt !~ '^[0-9a-f]{64}$' OR _hash IS NULL OR _hash !~ '^[0-9a-f]{64}$'
     OR _scheme IS DISTINCT FROM 'pbkdf2-sha256-hmac-v1' THEN
    RAISE EXCEPTION 'Invalid PIN record';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('seeds-approval-pin|' || _user_id::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user_id) THEN RAISE EXCEPTION 'Account unavailable'; END IF;
  SELECT revision INTO current_revision FROM public.approval_pins WHERE user_id = _user_id FOR UPDATE;
  IF coalesce(current_revision, 0) <> _expected_revision THEN RAISE EXCEPTION 'PIN revision changed'; END IF;
  IF (SELECT count(*) FROM public.approval_pin_events WHERE user_id = _user_id AND action IN ('created','changed') AND created_at > now() - interval '1 hour') >= 6 THEN
    RAISE EXCEPTION 'Too many PIN changes';
  END IF;
  IF current_revision IS NULL THEN
    SELECT coalesce(max(revision), 0) + 1 INTO next_revision FROM public.approval_pin_events
      WHERE user_id = _user_id AND action IN ('created','changed');
  ELSE
    next_revision := _expected_revision + 1;
  END IF;
  INSERT INTO public.approval_pins(user_id, salt, pin_hash, scheme, revision)
  VALUES (_user_id, _salt, _hash, _scheme, next_revision)
  ON CONFLICT (user_id) DO UPDATE SET salt = excluded.salt, pin_hash = excluded.pin_hash,
    scheme = excluded.scheme, revision = excluded.revision, changed_at = now(), failed_count = 0, locked_until = NULL;
  INSERT INTO public.approval_pin_events(user_id, action, revision)
  VALUES (_user_id, CASE WHEN current_revision IS NULL THEN 'created' ELSE 'changed' END, next_revision);
  RETURN next_revision;
END; $$;
REVOKE ALL ON FUNCTION public.set_approval_pin(uuid, integer, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_approval_pin(uuid, integer, text, text, text) TO service_role;

-- Each team reset is one identified batch: who ran it, why, and exactly which members it wiped.
-- The member notice is tied to a batch, so it can only reach the members that batch wiped.
CREATE TABLE public.approval_pin_reset_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor uuid NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.approval_pin_reset_members (
  batch_id uuid NOT NULL REFERENCES public.approval_pin_reset_batches(id),
  user_id uuid NOT NULL,
  old_revision integer NOT NULL,
  PRIMARY KEY (batch_id, user_id)
);
ALTER TABLE public.approval_pin_reset_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approval_pin_reset_members ENABLE ROW LEVEL SECURITY;
-- Read-only for the server: rows are written only by team_reset_approval_pins below.
REVOKE ALL ON public.approval_pin_reset_batches, public.approval_pin_reset_members FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.approval_pin_reset_batches, public.approval_pin_reset_members TO service_role;

-- Wipes every stored PIN and returns the id of the batch. Each member's wipe is logged in the permanent
-- history with the batch, the admin and the reason, and a waiting "forgot my PIN" reset is cancelled so
-- an old hash can never be applied later. Nothing is recorded when there is no stored PIN to wipe.
-- Approval choices are not changed: until a member sets a new PIN their sends fall back to the Telegram tap.
CREATE FUNCTION public.team_reset_approval_pins(_actor uuid, _reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer := 0; target uuid; old_revision integer; batch uuid;
BEGIN
  IF _actor IS NULL OR NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _actor AND role = 'admin') THEN
    RAISE EXCEPTION 'Only an admin can reset Seeds PINs';
  END IF;
  IF _reason IS NULL OR length(btrim(_reason)) < 10 OR length(_reason) > 200 THEN
    RAISE EXCEPTION 'Give a reason of 10 to 200 characters';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('seeds-approval-pin-team-reset', 0));
  INSERT INTO public.approval_pin_reset_batches(actor, reason) VALUES (_actor, btrim(_reason)) RETURNING id INTO batch;
  FOR target IN SELECT user_id FROM public.approval_pins ORDER BY user_id LOOP
    -- Same per-member lock, taken in the same order, as set_approval_pin.
    PERFORM pg_advisory_xact_lock(hashtextextended('seeds-approval-pin|' || target::text, 0));
    old_revision := NULL;
    DELETE FROM public.approval_pins WHERE user_id = target RETURNING revision INTO old_revision;
    IF old_revision IS NOT NULL THEN
      UPDATE public.approval_pin_holds SET status = 'cancelled', closed_at = now() WHERE user_id = target AND status = 'pending';
      INSERT INTO public.approval_pin_reset_members(batch_id, user_id, old_revision) VALUES (batch, target, old_revision);
      INSERT INTO public.approval_pin_events(user_id, action, revision, detail)
      VALUES (target, 'reset_by_team', old_revision, left('batch ' || batch::text || ' admin ' || _actor::text || ': ' || btrim(_reason), 300));
      n := n + 1;
    END IF;
  END LOOP;
  IF n = 0 THEN RAISE EXCEPTION 'No stored PIN to reset'; END IF;
  RETURN batch;
END; $$;
REVOKE ALL ON FUNCTION public.team_reset_approval_pins(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.team_reset_approval_pins(uuid, text) TO service_role;
