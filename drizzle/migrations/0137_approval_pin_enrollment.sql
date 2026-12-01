CREATE TABLE public.approval_pins (
  user_id uuid PRIMARY KEY,
  salt text NOT NULL CHECK (salt ~ '^[0-9a-f]{64}$'),
  pin_hash text NOT NULL CHECK (pin_hash ~ '^[0-9a-f]{64}$'),
  scheme text NOT NULL CHECK (scheme = 'pbkdf2-sha256-hmac-v1'),
  revision integer NOT NULL CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  changed_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.approval_pins TO service_role;
REVOKE ALL ON public.approval_pins FROM PUBLIC, anon, authenticated;
ALTER TABLE public.approval_pins ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.approval_pin_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('created', 'changed')),
  revision integer NOT NULL CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, revision)
);
GRANT SELECT ON public.approval_pin_events TO service_role;
REVOKE ALL ON public.approval_pin_events FROM PUBLIC, anon, authenticated;
ALTER TABLE public.approval_pin_events ENABLE ROW LEVEL SECURITY;
CREATE INDEX approval_pin_events_user_recent ON public.approval_pin_events(user_id, created_at DESC);

CREATE FUNCTION public.guard_approval_pin_events() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'PIN history is permanent';
END;
$$;
CREATE TRIGGER approval_pin_events_immutable BEFORE UPDATE OR DELETE ON public.approval_pin_events
FOR EACH ROW EXECUTE FUNCTION public.guard_approval_pin_events();
REVOKE ALL ON FUNCTION public.guard_approval_pin_events() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.set_approval_pin(_user_id uuid, _expected_revision integer, _salt text, _hash text, _scheme text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  current_revision integer;
  next_revision integer;
BEGIN
  IF _user_id IS NULL OR _expected_revision IS NULL OR _expected_revision < 0
     OR _salt IS NULL OR _salt !~ '^[0-9a-f]{64}$'
     OR _hash IS NULL OR _hash !~ '^[0-9a-f]{64}$'
     OR _scheme IS DISTINCT FROM 'pbkdf2-sha256-hmac-v1' THEN
    RAISE EXCEPTION 'Invalid PIN record';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('seeds-approval-pin|' || _user_id::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user_id) THEN
    RAISE EXCEPTION 'Account unavailable';
  END IF;
  SELECT revision INTO current_revision FROM public.approval_pins WHERE user_id = _user_id FOR UPDATE;
  IF coalesce(current_revision, 0) <> _expected_revision THEN
    RAISE EXCEPTION 'PIN revision changed';
  END IF;
  IF (SELECT count(*) FROM public.approval_pin_events WHERE user_id = _user_id AND created_at > now() - interval '1 hour') >= 6 THEN
    RAISE EXCEPTION 'Too many PIN changes';
  END IF;
  next_revision := _expected_revision + 1;
  INSERT INTO public.approval_pins(user_id, salt, pin_hash, scheme, revision)
  VALUES (_user_id, _salt, _hash, _scheme, next_revision)
  ON CONFLICT (user_id) DO UPDATE SET salt = excluded.salt, pin_hash = excluded.pin_hash,
    scheme = excluded.scheme, revision = excluded.revision, changed_at = now();
  INSERT INTO public.approval_pin_events(user_id, action, revision)
  VALUES (_user_id, CASE WHEN current_revision IS NULL THEN 'created' ELSE 'changed' END, next_revision);
  RETURN next_revision;
END;
$$;
REVOKE ALL ON FUNCTION public.set_approval_pin(uuid, integer, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_approval_pin(uuid, integer, text, text, text) TO service_role;

ALTER TABLE public.step_up_checks DROP CONSTRAINT step_up_checks_purpose_check;
ALTER TABLE public.step_up_checks ADD CONSTRAINT step_up_checks_purpose_check
CHECK (purpose IN ('key_link', 'confirm_factor', 'telegram_unlink', 'approval_pin'));
COMMENT ON TABLE public.approval_pins IS 'Enrollment only. A PIN does not authorize any trade, swap or withdrawal. Execution requires separate independently reviewed implementation.';