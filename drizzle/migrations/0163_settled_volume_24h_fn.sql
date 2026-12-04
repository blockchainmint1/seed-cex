CREATE OR REPLACE FUNCTION public.settled_volume_24h()
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(SUM(amount * price), 0)::numeric
  FROM public.trades
  WHERE status = 'settled' AND COALESCE(is_demo, false) = false
    AND created_at >= now() - interval '24 hours'
    AND amount > 0 AND price > 0
$$;
REVOKE EXECUTE ON FUNCTION public.settled_volume_24h() FROM public;
GRANT EXECUTE ON FUNCTION public.settled_volume_24h() TO anon, authenticated, service_role;