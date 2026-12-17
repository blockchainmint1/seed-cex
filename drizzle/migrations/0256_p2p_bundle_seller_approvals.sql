CREATE TABLE public.p2p_bundle_sellers (
  user_id uuid PRIMARY KEY,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','paused','declined')),
  admin_note text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid,
  reviewed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX p2p_bundle_sellers_review_idx ON public.p2p_bundle_sellers (status, requested_at);

CREATE TABLE public.p2p_bundle_seller_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('requested','approved','paused','declined')),
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX p2p_bundle_seller_events_seller_idx ON public.p2p_bundle_seller_events (seller_id, created_at DESC);
CREATE INDEX p2p_bundle_seller_events_created_idx ON public.p2p_bundle_seller_events (created_at DESC);

GRANT ALL ON public.p2p_bundle_sellers, public.p2p_bundle_seller_events TO service_role;
REVOKE ALL ON public.p2p_bundle_sellers, public.p2p_bundle_seller_events FROM PUBLIC, anon, authenticated;
ALTER TABLE public.p2p_bundle_sellers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.p2p_bundle_seller_events ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.request_p2p_bundle_seller(_user uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r public.p2p_bundle_sellers;
BEGIN
  IF _user IS NULL THEN RETURN 'missing'; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = _user AND closed_at IS NOT NULL) THEN RETURN 'closed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.p2p_profiles WHERE user_id = _user) THEN RETURN 'no_profile'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(_user::text, 4717));
  SELECT * INTO r FROM public.p2p_bundle_sellers WHERE user_id = _user FOR UPDATE;
  IF r.user_id IS NOT NULL AND r.status IN ('requested','approved') THEN RETURN r.status; END IF;

  INSERT INTO public.p2p_bundle_sellers (user_id, status, admin_note, requested_at, reviewed_by, reviewed_at, updated_at)
  VALUES (_user, 'requested', NULL, now(), NULL, NULL, now())
  ON CONFLICT (user_id) DO UPDATE SET
    status = 'requested', admin_note = NULL, requested_at = now(), reviewed_by = NULL, reviewed_at = NULL, updated_at = now();
  INSERT INTO public.p2p_bundle_seller_events (seller_id, actor_id, action) VALUES (_user, _user, 'requested');
  RETURN 'requested';
END $$;

CREATE FUNCTION public.review_p2p_bundle_seller(_actor uuid, _target uuid, _action text, _note text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r public.p2p_bundle_sellers;
  next_status text;
  clean_note text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _actor AND role = 'admin') THEN RETURN 'not_admin'; END IF;
  IF _action NOT IN ('approve','pause','decline') THEN RETURN 'bad_action'; END IF;
  clean_note := NULLIF(btrim(COALESCE(_note, '')), '');
  IF _action IN ('pause','decline') AND clean_note IS NULL THEN RETURN 'note_required'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(_target::text, 4717));
  SELECT * INTO r FROM public.p2p_bundle_sellers WHERE user_id = _target FOR UPDATE;
  IF r.user_id IS NULL THEN RETURN 'missing'; END IF;
  next_status := CASE _action WHEN 'approve' THEN 'approved' WHEN 'pause' THEN 'paused' ELSE 'declined' END;
  IF r.status = next_status AND r.admin_note IS NOT DISTINCT FROM clean_note THEN RETURN 'unchanged'; END IF;

  UPDATE public.p2p_bundle_sellers SET
    status = next_status, admin_note = clean_note, reviewed_by = _actor, reviewed_at = now(), updated_at = now()
  WHERE user_id = _target;
  INSERT INTO public.p2p_bundle_seller_events (seller_id, actor_id, action, note)
  VALUES (_target, _actor, next_status, clean_note);
  RETURN next_status;
END $$;

CREATE FUNCTION public.p2p_bundle_seller_history_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'P2P bundle seller history is append-only';
END $$;
CREATE TRIGGER p2p_bundle_seller_events_history
BEFORE UPDATE OR DELETE ON public.p2p_bundle_seller_events
FOR EACH ROW EXECUTE FUNCTION public.p2p_bundle_seller_history_guard();

REVOKE ALL ON FUNCTION public.request_p2p_bundle_seller(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.review_p2p_bundle_seller(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_p2p_bundle_seller(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.review_p2p_bundle_seller(uuid, uuid, text, text) TO service_role;

COMMENT ON TABLE public.p2p_bundle_sellers IS 'Seller approval to receive starter-bundle orders. Approval never proves funds; every coin and network must be checked again before an order.';
COMMENT ON TABLE public.p2p_bundle_seller_events IS 'Append-only request and admin decision history for P2P bundle sellers.';