-- On-demand full balance scan: every active link with no snapshot taken today, at any hour of day.
CREATE OR REPLACE FUNCTION public.links_for_balance_snapshot(p_limit int)
RETURNS TABLE (link_id uuid, user_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT l.id, l.user_id FROM public.hme_links l
  LEFT JOIN LATERAL (
    SELECT s.snap_date FROM public.member_balance_snapshots s
    WHERE s.link_id = l.id ORDER BY s.taken_at DESC LIMIT 1) last ON true
  WHERE l.status = 'active'
    AND (last.snap_date IS NULL OR last.snap_date < (now() AT TIME ZONE 'UTC')::date)
  ORDER BY last.snap_date NULLS FIRST
  LIMIT greatest(1, least(p_limit, 100));
$$;
REVOKE ALL ON FUNCTION public.links_for_balance_snapshot(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.links_for_balance_snapshot(int) TO service_role;

-- Same daily publish, plus an admin-forced run that writes today's figure immediately.
CREATE OR REPLACE FUNCTION public.publish_platform_balance_total(p_force boolean DEFAULT false)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d date := (now() AT TIME ZONE 'UTC')::date; t numeric; n int;
BEGIN
  UPDATE public.member_balance_snapshots SET holdings = '[]'::jsonb
  WHERE snap_date < d - 90 AND holdings <> '[]'::jsonb;
  IF NOT p_force THEN
    IF (now() AT TIME ZONE 'UTC')::time < time '00:30'
       OR EXISTS (SELECT 1 FROM public.platform_balance_published WHERE snap_date = d) THEN
      RETURN false;
    END IF;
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
  ON CONFLICT (snap_date) DO UPDATE SET usd_total = EXCLUDED.usd_total, wallets = EXCLUDED.wallets, published_at = now();
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.publish_platform_balance_total(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.publish_platform_balance_total(boolean) TO service_role;