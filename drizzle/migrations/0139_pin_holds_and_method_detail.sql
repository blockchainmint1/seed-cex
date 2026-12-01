ALTER TABLE public.approval_pin_events ADD COLUMN detail text;
ALTER TABLE public.approval_pin_events DROP CONSTRAINT approval_pin_events_action_check;
ALTER TABLE public.approval_pin_events ADD CONSTRAINT approval_pin_events_action_check
  CHECK (action IN ('created','changed','locked','method_changed','reset_held','reset_cancelled','reset_applied','reset_stale'));

CREATE TABLE public.approval_pin_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  from_revision integer NOT NULL CHECK (from_revision > 0),
  salt text NOT NULL CHECK (salt ~ '^[0-9a-f]{64}$'),
  pin_hash text NOT NULL CHECK (pin_hash ~ '^[0-9a-f]{64}$'),
  scheme text NOT NULL CHECK (scheme = 'pbkdf2-sha256-hmac-v1'),
  cancel_token_hash text NOT NULL CHECK (cancel_token_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','applied','cancelled','stale')),
  apply_after timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);
GRANT SELECT, INSERT ON public.approval_pin_holds TO service_role;
REVOKE ALL ON public.approval_pin_holds FROM PUBLIC, anon, authenticated;
ALTER TABLE public.approval_pin_holds ENABLE ROW LEVEL SECURITY;
CREATE UNIQUE INDEX approval_pin_holds_one_pending ON public.approval_pin_holds(user_id) WHERE status = 'pending';
CREATE UNIQUE INDEX approval_pin_holds_token ON public.approval_pin_holds(cancel_token_hash);

-- Cancel by the one-time link token (owner may be locked out of the session).
CREATE FUNCTION public.cancel_pin_hold(_token_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE h public.approval_pin_holds%ROWTYPE;
BEGIN
  UPDATE public.approval_pin_holds SET status = 'cancelled', closed_at = now()
   WHERE cancel_token_hash = _token_hash AND status = 'pending' RETURNING * INTO h;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.approval_pin_events(user_id, action, revision, detail) VALUES (h.user_id, 'reset_cancelled', h.from_revision, 'link');
  RETURN true;
END; $$;

CREATE FUNCTION public.cancel_my_pin_hold(_user_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE h public.approval_pin_holds%ROWTYPE;
BEGIN
  UPDATE public.approval_pin_holds SET status = 'cancelled', closed_at = now()
   WHERE user_id = _user_id AND status = 'pending' RETURNING * INTO h;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.approval_pin_events(user_id, action, revision, detail) VALUES (h.user_id, 'reset_cancelled', h.from_revision, 'account');
  RETURN true;
END; $$;

-- Applies a due hold once. A PIN changed since the hold makes it stale.
CREATE FUNCTION public.apply_due_pin_hold(_user_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE h public.approval_pin_holds%ROWTYPE; cur integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('seeds-approval-pin|' || _user_id::text, 0));
  SELECT * INTO h FROM public.approval_pin_holds WHERE user_id = _user_id AND status = 'pending' AND apply_after <= now() FOR UPDATE;
  IF NOT FOUND THEN RETURN 'none'; END IF;
  SELECT revision INTO cur FROM public.approval_pins WHERE user_id = _user_id FOR UPDATE;
  IF cur IS DISTINCT FROM h.from_revision THEN
    UPDATE public.approval_pin_holds SET status = 'stale', closed_at = now() WHERE id = h.id;
    INSERT INTO public.approval_pin_events(user_id, action, revision, detail) VALUES (_user_id, 'reset_stale', h.from_revision, NULL);
    RETURN 'stale';
  END IF;
  UPDATE public.approval_pins SET salt = h.salt, pin_hash = h.pin_hash, scheme = h.scheme, revision = cur + 1,
    changed_at = now(), failed_count = 0, locked_until = NULL WHERE user_id = _user_id;
  UPDATE public.approval_pin_holds SET status = 'applied', closed_at = now() WHERE id = h.id;
  INSERT INTO public.approval_pin_events(user_id, action, revision, detail) VALUES (_user_id, 'changed', cur + 1, 'held_reset');
  RETURN 'applied';
END; $$;

-- A held reset of a changed PIN must not survive a normal change.
CREATE FUNCTION public.hold_pin_reset(_user_id uuid, _from_revision integer, _salt text, _hash text, _scheme text, _token_hash text, _hours integer)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cur integer; at timestamptz;
BEGIN
  IF _hours IS NULL OR _hours < 24 THEN RAISE EXCEPTION 'Hold too short'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('seeds-approval-pin|' || _user_id::text, 0));
  SELECT revision INTO cur FROM public.approval_pins WHERE user_id = _user_id FOR UPDATE;
  IF cur IS NULL OR cur <> _from_revision THEN RAISE EXCEPTION 'PIN revision changed'; END IF;
  IF EXISTS (SELECT 1 FROM public.approval_pin_holds WHERE user_id = _user_id AND status = 'pending') THEN
    RAISE EXCEPTION 'A PIN reset is already waiting';
  END IF;
  at := now() + make_interval(hours => _hours);
  INSERT INTO public.approval_pin_holds(user_id, from_revision, salt, pin_hash, scheme, cancel_token_hash, apply_after)
  VALUES (_user_id, _from_revision, _salt, _hash, _scheme, _token_hash, at);
  INSERT INTO public.approval_pin_events(user_id, action, revision, detail) VALUES (_user_id, 'reset_held', _from_revision, NULL);
  RETURN at;
END; $$;

REVOKE ALL ON FUNCTION public.cancel_pin_hold(text), public.cancel_my_pin_hold(uuid), public.apply_due_pin_hold(uuid),
  public.hold_pin_reset(uuid, integer, text, text, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_pin_hold(text), public.cancel_my_pin_hold(uuid), public.apply_due_pin_hold(uuid),
  public.hold_pin_reset(uuid, integer, text, text, text, text, integer) TO service_role;