CREATE TABLE public.platform_balance_published (
  snap_date date PRIMARY KEY,
  usd_total numeric NOT NULL,
  wallets int NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.platform_balance_published TO service_role;
ALTER TABLE public.platform_balance_published ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.publish_platform_balance_total()
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d date := (now() AT TIME ZONE 'UTC')::date; t numeric; n int;
BEGIN
  UPDATE public.member_balance_snapshots SET holdings = '[]'::jsonb
  WHERE snap_date < d - 90 AND holdings <> '[]'::jsonb;
  IF (now() AT TIME ZONE 'UTC')::time < time '00:30'
     OR EXISTS (SELECT 1 FROM public.platform_balance_published WHERE snap_date = d) THEN
    RETURN false;
  END IF;
  SELECT coalesce(sum(x.usd_total), 0), count(*)::int INTO t, n
  FROM public.hme_links l
  JOIN LATERAL (
    SELECT s.usd_total FROM public.member_balance_snapshots s
    WHERE s.link_id = l.id AND s.complete AND s.taken_at > now() - interval '48 hours'
    ORDER BY s.taken_at DESC LIMIT 1) x ON true
  WHERE l.status = 'active';
  t := CASE WHEN t < 100000 THEN round(t, -2) ELSE round(t, -3) END;
  INSERT INTO public.platform_balance_published (snap_date, usd_total, wallets) VALUES (d, t, n)
  ON CONFLICT (snap_date) DO NOTHING;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.publish_platform_balance_total() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.publish_platform_balance_total() TO service_role;

CREATE OR REPLACE FUNCTION public.platform_balance_total()
RETURNS TABLE (usd_total numeric, wallets int, as_of timestamptz) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.usd_total, p.wallets, p.published_at FROM public.platform_balance_published p
  WHERE p.wallets >= 20 ORDER BY p.snap_date DESC LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.platform_balance_total() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.platform_balance_total() TO anon, authenticated, service_role;