CREATE TABLE public.member_plans (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  plan text NOT NULL CHECK (plan IN ('plus','pro')),
  term text NOT NULL CHECK (term IN ('month','year')),
  paid_until timestamptz NOT NULL,
  reminder_stage smallint NOT NULL DEFAULT 0 CHECK (reminder_stage BETWEEN 0 AND 4),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX member_plans_due_idx ON public.member_plans (paid_until) WHERE reminder_stage < 4;

CREATE TABLE public.plan_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  plan text NOT NULL CHECK (plan IN ('plus','pro')),
  term text NOT NULL CHECK (term IN ('month','year')),
  amount_usd numeric(10,2) NOT NULL CHECK (amount_usd > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','underpaid','extra')),
  invoice_id text UNIQUE,
  checkout_url text,
  invoice_expires_at timestamptz,
  paid_at timestamptz,
  paid_chain text,
  paid_asset text,
  period_start timestamptz,
  period_end timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX plan_invoices_user_idx ON public.plan_invoices (user_id, created_at DESC);

ALTER TABLE public.member_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plan_invoices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.member_plans, public.plan_invoices FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.member_plans, public.plan_invoices TO service_role;

CREATE FUNCTION public.confirm_plan_payment(_id uuid, _invoice text, _chain text, _asset text, _now timestamptz DEFAULT now())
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
  end_at := start_at + CASE r.term WHEN 'year' THEN interval '1 year' ELSE interval '1 month' END;

  UPDATE public.plan_invoices SET status = 'paid', paid_at = _now, paid_chain = _chain, paid_asset = _asset,
    period_start = start_at, period_end = end_at, checkout_url = NULL, updated_at = _now WHERE id = _id;
  INSERT INTO public.member_plans (user_id, plan, term, paid_until, reminder_stage, updated_at)
  VALUES (r.user_id, r.plan, r.term, end_at, 0, _now)
  ON CONFLICT (user_id) DO UPDATE SET plan = EXCLUDED.plan, term = EXCLUDED.term, paid_until = EXCLUDED.paid_until, reminder_stage = 0, updated_at = _now;
  RETURN QUERY SELECT 'confirmed'::text, end_at;
END $$;

CREATE FUNCTION public.claim_plan_reminder(_user uuid, _paid_until timestamptz, _stage smallint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n int;
BEGIN
  UPDATE public.member_plans SET reminder_stage = _stage
   WHERE user_id = _user AND paid_until = _paid_until AND reminder_stage < _stage;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

REVOKE ALL ON FUNCTION public.confirm_plan_payment(uuid, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_plan_reminder(uuid, timestamptz, smallint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_plan_payment(uuid, text, text, text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_plan_reminder(uuid, timestamptz, smallint) TO service_role;