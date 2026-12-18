CREATE OR REPLACE FUNCTION public.admin_grant_plan(_actor uuid, _user uuid, _plan text, _until timestamptz, _note text, _now timestamptz DEFAULT now())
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
  IF _until IS NULL OR _until <= _now OR _until > _now + interval '13 months' THEN RETURN 'bad_date'; END IF;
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
REVOKE ALL ON FUNCTION public.admin_grant_plan(uuid, uuid, text, timestamptz, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_grant_plan(uuid, uuid, text, timestamptz, text, timestamptz) TO service_role;