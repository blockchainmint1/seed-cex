CREATE FUNCTION public.claim_miner_pro_month(_user uuid) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE cur public.member_plans; ends timestamptz; at_time timestamptz := now();
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(_user::text, 4411));
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user AND closed_at IS NULL AND hm_member_id IS NOT NULL) THEN RETURN 'no_member'; END IF;
  IF EXISTS (SELECT 1 FROM public.plan_grant_events WHERE user_id = _user AND action = 'grant' AND note = 'Miner gift: 100+ MH/s, one free month of Pro') THEN RETURN 'already_used'; END IF;
  SELECT * INTO cur FROM public.member_plans WHERE user_id = _user FOR UPDATE;
  ends := greatest(at_time, coalesce(cur.paid_until, at_time)) + interval '1 month';
  INSERT INTO public.member_plans(user_id, plan, term, paid_until, reminder_stage, updated_at)
  VALUES (_user, 'pro', 'month', ends, 0, at_time)
  ON CONFLICT(user_id) DO UPDATE SET plan = 'pro', term = 'month', paid_until = ends, reminder_stage = 0, updated_at = at_time;
  INSERT INTO public.plan_grant_events(user_id, actor_id, action, plan, paid_until, prev_plan, prev_paid_until, note, created_at)
  VALUES (_user, _user, 'grant', 'pro', ends, cur.plan, cur.paid_until, 'Miner gift: 100+ MH/s, one free month of Pro', at_time);
  RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION public.claim_miner_pro_month(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_miner_pro_month(uuid) TO service_role;
COMMENT ON FUNCTION public.claim_miner_pro_month(uuid) IS 'Server-only: call only after authenticated member requests activation and Honest.Money confirms 100+ total MH/s. Atomic once-only gift; never stores hash amounts.';