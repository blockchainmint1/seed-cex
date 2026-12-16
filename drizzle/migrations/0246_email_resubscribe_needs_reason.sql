-- Audit SB1: an unsubscribed address goes back on the news list only with a typed reason on record.
ALTER TABLE public.email_subscriber_events ADD COLUMN reason text;
COMMENT ON COLUMN public.email_subscriber_events.reason IS 'Typed by the admin who switched an unsubscribed address back on (audit SB1). Null for every other change.';

CREATE OR REPLACE FUNCTION public.set_email_subscription(_email text, _name text, _subscribed boolean, _source text, _by uuid)
RETURNS text
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE _e text := lower(btrim(_email)); _want text := CASE WHEN _subscribed THEN 'subscribed' ELSE 'unsubscribed' END; _old text;
BEGIN
  IF _e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR length(_e) > 254 THEN RAISE EXCEPTION 'Invalid email address'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('email_sub:' || _e, 0));
  SELECT status INTO _old FROM public.email_subscribers WHERE email = _e;
  IF _old IS NULL THEN
    INSERT INTO public.email_subscribers (email, name, status, source) VALUES (_e, nullif(btrim(coalesce(_name, '')), ''), _want, left(_source, 40));
  ELSIF _old = _want THEN
    RETURN 'unchanged';
  ELSE
    -- Unsubscribed -> subscribed never happens here; it needs resubscribe_email_with_reason.
    IF _want = 'subscribed' THEN RAISE EXCEPTION 'RESUBSCRIBE_NEEDS_REASON'; END IF;
    UPDATE public.email_subscribers SET status = _want, updated_at = now(), name = coalesce(nullif(btrim(coalesce(_name, '')), ''), name) WHERE email = _e;
  END IF;
  INSERT INTO public.email_subscriber_events (email, action, source, by_admin) VALUES (_e, _want, left(_source, 40), _by);
  RETURN _want;
END;
$$;

CREATE FUNCTION public.resubscribe_email_with_reason(_email text, _reason text, _by uuid)
RETURNS text
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE _e text := lower(btrim(_email)); _r text := btrim(coalesce(_reason, '')); _old text;
BEGIN
  IF _by IS NULL THEN RAISE EXCEPTION 'An admin is required'; END IF;
  IF length(_r) < 10 OR length(_r) > 500 THEN RAISE EXCEPTION 'RESUBSCRIBE_NEEDS_REASON'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('email_sub:' || _e, 0));
  SELECT status INTO _old FROM public.email_subscribers WHERE email = _e;
  IF _old IS NULL THEN RAISE EXCEPTION 'Unknown subscriber'; END IF;
  IF _old = 'subscribed' THEN RETURN 'unchanged'; END IF;
  UPDATE public.email_subscribers SET status = 'subscribed', updated_at = now() WHERE email = _e;
  INSERT INTO public.email_subscriber_events (email, action, source, by_admin, reason) VALUES (_e, 'subscribed', 'admin_reason', _by, _r);
  RETURN 'subscribed';
END;
$$;
REVOKE ALL ON FUNCTION public.resubscribe_email_with_reason(text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resubscribe_email_with_reason(text, text, uuid) TO service_role;