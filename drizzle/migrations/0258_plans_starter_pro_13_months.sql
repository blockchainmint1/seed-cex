ALTER TABLE public.member_plans DROP CONSTRAINT member_plans_plan_check;
ALTER TABLE public.member_plans ADD CONSTRAINT member_plans_plan_check CHECK (plan IN ('plus','starter','pro'));
ALTER TABLE public.plan_invoices DROP CONSTRAINT plan_invoices_plan_check;
ALTER TABLE public.plan_invoices ADD CONSTRAINT plan_invoices_plan_check CHECK (plan IN ('plus','starter','pro'));
-- Months this checkout pays for, written by the server from plans.ts. NULL = a checkout from before this change (month = 1, year = 12).
ALTER TABLE public.plan_invoices ADD COLUMN months smallint CHECK (months BETWEEN 1 AND 13);

CREATE OR REPLACE FUNCTION public.confirm_plan_payment(_id uuid, _invoice text, _chain text, _asset text, _now timestamptz DEFAULT now())
RETURNS TABLE(result text, paid_until timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r public.plan_invoices;
  cur public.member_plans;
  start_at timestamptz;
  end_at timestamptz;
  new_rank int;
  cur_rank int;
BEGIN
  SELECT * INTO r FROM public.plan_invoices WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RETURN QUERY SELECT 'missing'::text, NULL::timestamptz; RETURN; END IF;
  IF r.status NOT IN ('pending','underpaid') THEN RETURN QUERY SELECT 'noop'::text, r.period_end; RETURN; END IF;
  IF _invoice IS NULL OR r.invoice_id IS DISTINCT FROM _invoice THEN RETURN QUERY SELECT 'mismatch'::text, NULL::timestamptz; RETURN; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(r.user_id::text, 4411));
  SELECT * INTO cur FROM public.member_plans WHERE user_id = r.user_id FOR UPDATE;
  new_rank := CASE r.plan WHEN 'pro' THEN 2 ELSE 1 END;
  cur_rank := CASE WHEN cur.user_id IS NULL OR cur.paid_until <= _now THEN 0 WHEN cur.plan = 'pro' THEN 2 ELSE 1 END;

  IF cur_rank > new_rank THEN
    UPDATE public.plan_invoices SET status = 'extra', paid_at = _now, paid_chain = _chain, paid_asset = _asset, checkout_url = NULL, updated_at = _now WHERE id = _id;
    RETURN QUERY SELECT 'extra'::text, cur.paid_until; RETURN;
  END IF;

  start_at := CASE WHEN cur_rank = new_rank THEN cur.paid_until ELSE _now END;
  end_at := start_at + make_interval(months => COALESCE(r.months, CASE r.term WHEN 'year' THEN 12 ELSE 1 END)::int);

  UPDATE public.plan_invoices SET status = 'paid', paid_at = _now, paid_chain = _chain, paid_asset = _asset,
    period_start = start_at, period_end = end_at, checkout_url = NULL, updated_at = _now WHERE id = _id;
  INSERT INTO public.member_plans (user_id, plan, term, paid_until, reminder_stage, updated_at)
  VALUES (r.user_id, r.plan, r.term, end_at, 0, _now)
  ON CONFLICT (user_id) DO UPDATE SET plan = EXCLUDED.plan, term = EXCLUDED.term, paid_until = EXCLUDED.paid_until, reminder_stage = 0, updated_at = _now;
  RETURN QUERY SELECT 'confirmed'::text, end_at;
END $$;
REVOKE ALL ON FUNCTION public.confirm_plan_payment(uuid, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_plan_payment(uuid, text, text, text, timestamptz) TO service_role;