CREATE TABLE public.email_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject text NOT NULL,
  body text NOT NULL,
  eyebrow text,
  button_label text,
  button_url text,
  audience text NOT NULL,
  audience_label text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('class', 'news')),
  track_links boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.email_campaigns TO service_role;
REVOKE ALL ON public.email_campaigns FROM anon, authenticated, PUBLIC;
ALTER TABLE public.email_campaigns ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.email_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid REFERENCES public.email_campaigns(id) ON DELETE RESTRICT,
  user_id uuid,
  to_email text NOT NULL CHECK (to_email = lower(to_email)),
  to_name text,
  template text NOT NULL,
  subject text NOT NULL,
  status text NOT NULL CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'skipped')),
  note text,
  ses_message_id text,
  sent_by uuid,
  click_count integer NOT NULL DEFAULT 0,
  last_clicked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE UNIQUE INDEX email_messages_campaign_email_uq ON public.email_messages (campaign_id, to_email) WHERE campaign_id IS NOT NULL;
CREATE INDEX email_messages_email_idx ON public.email_messages (to_email, created_at DESC);
CREATE INDEX email_messages_user_idx ON public.email_messages (user_id, created_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX email_messages_campaign_status_idx ON public.email_messages (campaign_id, status) WHERE campaign_id IS NOT NULL;
CREATE INDEX email_messages_created_idx ON public.email_messages (created_at DESC);
GRANT ALL ON public.email_messages TO service_role;
REVOKE ALL ON public.email_messages FROM anon, authenticated, PUBLIC;
ALTER TABLE public.email_messages ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.email_link_clicks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.email_messages(id) ON DELETE CASCADE,
  campaign_id uuid,
  url text NOT NULL,
  clicked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_link_clicks_message_idx ON public.email_link_clicks (message_id, clicked_at DESC);
CREATE INDEX email_link_clicks_campaign_idx ON public.email_link_clicks (campaign_id) WHERE campaign_id IS NOT NULL;
GRANT ALL ON public.email_link_clicks TO service_role;
REVOKE ALL ON public.email_link_clicks FROM anon, authenticated, PUBLIC;
ALTER TABLE public.email_link_clicks ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.email_subscribers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  name text,
  status text NOT NULL DEFAULT 'subscribed' CHECK (status IN ('subscribed', 'unsubscribed')),
  source text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.email_subscribers TO service_role;
REVOKE ALL ON public.email_subscribers FROM anon, authenticated, PUBLIC;
ALTER TABLE public.email_subscribers ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.email_subscriber_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  action text NOT NULL CHECK (action IN ('subscribed', 'unsubscribed')),
  source text NOT NULL,
  by_admin uuid,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_subscriber_events_email_idx ON public.email_subscriber_events (email, at DESC);
GRANT ALL ON public.email_subscriber_events TO service_role;
REVOKE ALL ON public.email_subscriber_events FROM anon, authenticated, PUBLIC;
ALTER TABLE public.email_subscriber_events ENABLE ROW LEVEL SECURITY;

-- Hands out the next unsent emails of one send, so two presses of Send can never email the same person twice.
CREATE FUNCTION public.claim_email_batch(_campaign uuid, _n integer)
RETURNS SETOF public.email_messages
LANGUAGE sql
SET search_path = public
AS $$
  UPDATE public.email_messages m SET status = 'sending'
  WHERE m.id IN (
    SELECT id FROM public.email_messages
    WHERE campaign_id = _campaign AND status = 'queued'
    ORDER BY created_at, id
    LIMIT least(greatest(_n, 1), 100)
    FOR UPDATE SKIP LOCKED
  )
  RETURNING m.*;
$$;
REVOKE ALL ON FUNCTION public.claim_email_batch(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_email_batch(uuid, integer) TO service_role;

-- Records one link click. Returns false when the email is unknown.
CREATE FUNCTION public.record_email_click(_message uuid, _url text)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE _campaign uuid;
BEGIN
  UPDATE public.email_messages SET click_count = click_count + 1, last_clicked_at = now()
  WHERE id = _message RETURNING campaign_id INTO _campaign;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.email_link_clicks (message_id, campaign_id, url) VALUES (_message, _campaign, left(_url, 2000));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.record_email_click(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_email_click(uuid, text) TO service_role;

-- Sets one address to subscribed or unsubscribed and writes the history line only when something changed.
CREATE FUNCTION public.set_email_subscription(_email text, _name text, _subscribed boolean, _source text, _by uuid)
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
    UPDATE public.email_subscribers SET status = _want, updated_at = now(), name = coalesce(nullif(btrim(coalesce(_name, '')), ''), name) WHERE email = _e;
  END IF;
  INSERT INTO public.email_subscriber_events (email, action, source, by_admin) VALUES (_e, _want, left(_source, 40), _by);
  RETURN _want;
END;
$$;
REVOKE ALL ON FUNCTION public.set_email_subscription(text, text, boolean, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_email_subscription(text, text, boolean, text, uuid) TO service_role;

-- History starts from day one: copy the To the Moon admin emails already sent.
INSERT INTO public.email_messages (to_email, to_name, template, subject, status, sent_by, created_at, sent_at)
SELECT lower(e.to_email), r.full_name, 'ignite-' || e.kind, e.subject, e.status, e.sent_by, e.sent_at, CASE WHEN e.status = 'sent' THEN e.sent_at END
FROM public.ignite_admin_emails e JOIN public.ignite_registrations r ON r.id = e.registration_id;