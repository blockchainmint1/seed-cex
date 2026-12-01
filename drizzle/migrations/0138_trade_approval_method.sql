ALTER TABLE public.profiles ADD COLUMN trade_approval_method text NOT NULL DEFAULT 'telegram' CHECK (trade_approval_method IN ('telegram','pin','both'));
ALTER TABLE public.approval_pins ADD COLUMN failed_count integer NOT NULL DEFAULT 0, ADD COLUMN locked_until timestamptz;
ALTER TABLE public.send_approvals ADD COLUMN needs_pin boolean NOT NULL DEFAULT false, ADD COLUMN needs_tap boolean NOT NULL DEFAULT true,
  ADD COLUMN pin_verified_at timestamptz, ADD COLUMN tap_verified_at timestamptz;
ALTER TABLE public.approval_pin_events DROP CONSTRAINT approval_pin_events_action_check;
ALTER TABLE public.approval_pin_events DROP CONSTRAINT approval_pin_events_user_id_revision_key;
ALTER TABLE public.approval_pin_events ADD CONSTRAINT approval_pin_events_action_check CHECK (action IN ('created','changed','locked','method_changed'));
CREATE UNIQUE INDEX approval_pin_events_one_per_revision ON public.approval_pin_events(user_id, revision) WHERE action IN ('created','changed');

CREATE OR REPLACE FUNCTION public.send_approvals_guard()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Send approvals are permanent records'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.link_id IS DISTINCT FROM OLD.link_id
     OR NEW.purpose IS DISTINCT FROM OLD.purpose OR NEW.ref_id IS DISTINCT FROM OLD.ref_id OR NEW.leg IS DISTINCT FROM OLD.leg
     OR NEW.asset IS DISTINCT FROM OLD.asset OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.from_address IS DISTINCT FROM OLD.from_address OR NEW.to_address IS DISTINCT FROM OLD.to_address
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.needs_pin IS DISTINCT FROM OLD.needs_pin OR NEW.needs_tap IS DISTINCT FROM OLD.needs_tap THEN
    RAISE EXCEPTION 'What was approved can never change';
  END IF;
  IF (OLD.pin_verified_at IS NOT NULL AND NEW.pin_verified_at IS DISTINCT FROM OLD.pin_verified_at)
     OR (OLD.tap_verified_at IS NOT NULL AND NEW.tap_verified_at IS DISTINCT FROM OLD.tap_verified_at)
     OR (OLD.status <> 'pending' AND (NEW.pin_verified_at IS DISTINCT FROM OLD.pin_verified_at OR NEW.tap_verified_at IS DISTINCT FROM OLD.tap_verified_at)) THEN
    RAISE EXCEPTION 'Approval checks are recorded once';
  END IF;
  IF NEW.expires_at IS DISTINCT FROM OLD.expires_at
     AND NOT (OLD.purpose = 'order' AND OLD.status = 'pending' AND NEW.status = 'approved') THEN
    RAISE EXCEPTION 'What was approved can never change';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'pending' AND NEW.status IN ('approved', 'declined', 'expired', 'cancelled'))
    OR (OLD.status = 'approved' AND NEW.status IN ('used', 'expired', 'cancelled'))
  ) THEN
    RAISE EXCEPTION 'Send approval cannot go from % to %', OLD.status, NEW.status;
  END IF;
  IF OLD.status = 'pending' AND NEW.status = 'approved' AND (
       (NEW.needs_pin AND NEW.pin_verified_at IS NULL) OR (NEW.needs_pin AND NEW.needs_tap AND NEW.tap_verified_at IS NULL)) THEN
    RAISE EXCEPTION 'This approval still needs its PIN or Telegram tap';
  END IF;
  IF OLD.txid IS NOT NULL AND NEW.txid IS DISTINCT FROM OLD.txid THEN
    RAISE EXCEPTION 'A recorded transaction id can never change';
  END IF;
  RETURN NEW;
END;
$function$;

-- Counts the try BEFORE the hash is checked, so parallel guesses can't share one remaining try.
CREATE FUNCTION public.begin_pin_attempt(_user_id uuid)
RETURNS TABLE(salt text, pin_hash text, revision integer, locked_until timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.approval_pins%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.approval_pins p WHERE p.user_id = _user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No PIN'; END IF;
  IF r.locked_until IS NOT NULL AND r.locked_until > now() THEN
    RETURN QUERY SELECT NULL::text, NULL::text, r.revision, r.locked_until; RETURN;
  END IF;
  IF r.failed_count + 1 >= 5 THEN
    UPDATE public.approval_pins p SET failed_count = 5, locked_until = now() + interval '1 hour' WHERE p.user_id = _user_id;
  ELSE
    UPDATE public.approval_pins p SET failed_count = r.failed_count + 1, locked_until = NULL WHERE p.user_id = _user_id;
  END IF;
  RETURN QUERY SELECT r.salt, r.pin_hash, r.revision, NULL::timestamptz;
END; $$;

-- A correct PIN clears the counter and any lock this attempt itself set.
CREATE FUNCTION public.finish_pin_attempt(_user_id uuid, _revision integer, _ok boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.approval_pins%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.approval_pins p WHERE p.user_id = _user_id FOR UPDATE;
  IF NOT FOUND OR r.revision <> _revision THEN RETURN false; END IF;
  IF _ok THEN
    UPDATE public.approval_pins p SET failed_count = 0, locked_until = NULL WHERE p.user_id = _user_id;
    RETURN true;
  END IF;
  IF r.locked_until IS NOT NULL AND r.failed_count >= 5 THEN
    INSERT INTO public.approval_pin_events(user_id, action, revision) VALUES (_user_id, 'locked', r.revision);
    UPDATE public.approval_pins p SET failed_count = 0 WHERE p.user_id = _user_id;
  END IF;
  RETURN false;
END; $$;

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
  next_revision := _expected_revision + 1;
  INSERT INTO public.approval_pins(user_id, salt, pin_hash, scheme, revision)
  VALUES (_user_id, _salt, _hash, _scheme, next_revision)
  ON CONFLICT (user_id) DO UPDATE SET salt = excluded.salt, pin_hash = excluded.pin_hash,
    scheme = excluded.scheme, revision = excluded.revision, changed_at = now(), failed_count = 0, locked_until = NULL;
  INSERT INTO public.approval_pin_events(user_id, action, revision)
  VALUES (_user_id, CASE WHEN current_revision IS NULL THEN 'created' ELSE 'changed' END, next_revision);
  RETURN next_revision;
END; $$;

REVOKE ALL ON FUNCTION public.begin_pin_attempt(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_pin_attempt(uuid, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_pin_attempt(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_pin_attempt(uuid, integer, boolean) TO service_role;
GRANT INSERT ON public.approval_pin_events TO service_role;