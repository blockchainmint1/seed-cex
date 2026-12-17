CREATE TABLE public.plan_grant_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('grant','end')),
  plan text NOT NULL CHECK (plan IN ('starter','pro')),
  paid_until timestamptz NOT NULL,
  prev_plan text,
  prev_paid_until timestamptz,
  note text CHECK (note IS NULL OR char_length(note) <= 300),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX plan_grant_events_user_idx ON public.plan_grant_events (user_id, created_at DESC);
CREATE INDEX plan_grant_events_created_idx ON public.plan_grant_events (created_at DESC);
REVOKE ALL ON public.plan_grant_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.plan_grant_events TO service_role;
ALTER TABLE public.plan_grant_events ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.plan_grant_events_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'plan_grant_events is append-only';
END $$;
CREATE TRIGGER plan_grant_events_no_change BEFORE UPDATE OR DELETE ON public.plan_grant_events
  FOR EACH ROW EXECUTE FUNCTION public.plan_grant_events_append_only();
REVOKE ALL ON FUNCTION public.plan_grant_events_append_only() FROM PUBLIC, anon, authenticated;

-- Give a member a plan for free. Server-only. Never leaves the member with less than they already hold.
CREATE FUNCTION public.admin_grant_plan(_actor uuid, _user uuid, _plan text, _until timestamptz, _note text, _now timestamptz DEFAULT now())
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  cur public.member_plans;
  new_rank int;
  cur_rank int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.profiles p ON p.id = ur.user_id
                  WHERE ur.user_id = _actor AND ur.role = 'admin' AND p.closed_at IS NULL) THEN
    RETURN 'not_admin';
  END IF;
  IF _plan IS NULL OR _plan NOT IN ('starter','pro') THEN RETURN 'bad_plan'; END IF;
  IF _until IS NULL OR _until <= _now OR _until > _now + interval '10 years' THEN RETURN 'bad_date'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user AND closed_at IS NULL) THEN RETURN 'no_member'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(_user::text, 4411));
  SELECT * INTO cur FROM public.member_plans WHERE user_id = _user FOR UPDATE;
  new_rank := CASE _plan WHEN 'pro' THEN 2 ELSE 1 END;
  cur_rank := CASE WHEN cur.user_id IS NULL OR cur.paid_until <= _now THEN 0 WHEN cur.plan = 'pro' THEN 2 ELSE 1 END;

  IF cur_rank > new_rank THEN RETURN 'higher_plan'; END IF;
  IF cur_rank > 0 AND cur.paid_until >= _until THEN
    RETURN CASE WHEN cur_rank = new_rank THEN 'already_longer' ELSE 'would_cut_short' END;
  END IF;

  INSERT INTO public.member_plans (user_id, plan, term, paid_until, reminder_stage, updated_at)
  VALUES (_user, _plan, 'month', _until, 0, _now)
  ON CONFLICT (user_id) DO UPDATE SET plan = EXCLUDED.plan, term = EXCLUDED.term, paid_until = EXCLUDED.paid_until, reminder_stage = 0, updated_at = _now;
  INSERT INTO public.plan_grant_events (user_id, actor_id, action, plan, paid_until, prev_plan, prev_paid_until, note, created_at)
  VALUES (_user, _actor, 'grant', _plan, _until, cur.plan, cur.paid_until, NULLIF(btrim(left(coalesce(_note, ''), 300)), ''), _now);
  RETURN 'ok';
END $$;

-- End a free plan early. Only while the member's plan is still exactly the gift (no payment has changed it since).
CREATE FUNCTION public.admin_end_plan_grant(_actor uuid, _user uuid, _now timestamptz DEFAULT now())
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  cur public.member_plans;
  ev public.plan_grant_events;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.profiles p ON p.id = ur.user_id
                  WHERE ur.user_id = _actor AND ur.role = 'admin' AND p.closed_at IS NULL) THEN
    RETURN 'not_admin';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(_user::text, 4411));
  SELECT * INTO cur FROM public.member_plans WHERE user_id = _user FOR UPDATE;
  SELECT * INTO ev FROM public.plan_grant_events WHERE user_id = _user ORDER BY created_at DESC, id DESC LIMIT 1;
  IF cur.user_id IS NULL OR ev.id IS NULL OR ev.action <> 'grant'
     OR cur.plan <> ev.plan OR cur.paid_until <> ev.paid_until OR cur.paid_until <= _now THEN
    RETURN 'not_free';
  END IF;

  IF ev.prev_plan IS NOT NULL AND ev.prev_paid_until > _now THEN
    UPDATE public.member_plans SET plan = ev.prev_plan, paid_until = ev.prev_paid_until, reminder_stage = 0, updated_at = _now WHERE user_id = _user;
  ELSE
    DELETE FROM public.member_plans WHERE user_id = _user;
  END IF;
  INSERT INTO public.plan_grant_events (user_id, actor_id, action, plan, paid_until, prev_plan, prev_paid_until, created_at)
  VALUES (_user, _actor, 'end', ev.plan, _now, cur.plan, cur.paid_until, _now);
  RETURN 'ok';
END $$;

REVOKE ALL ON FUNCTION public.admin_grant_plan(uuid, uuid, text, timestamptz, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_end_plan_grant(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_grant_plan(uuid, uuid, text, timestamptz, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_end_plan_grant(uuid, uuid, timestamptz) TO service_role;