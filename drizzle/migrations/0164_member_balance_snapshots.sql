CREATE TABLE public.member_balance_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL REFERENCES public.hme_links(id),
  user_id uuid NOT NULL,
  snap_date date NOT NULL,
  taken_at timestamptz NOT NULL DEFAULT now(),
  holdings jsonb NOT NULL DEFAULT '[]'::jsonb,
  usd_total numeric NOT NULL DEFAULT 0,
  complete boolean NOT NULL DEFAULT true,
  UNIQUE (link_id, snap_date)
);
CREATE INDEX member_balance_snapshots_link_taken_idx ON public.member_balance_snapshots (link_id, taken_at DESC);
GRANT ALL ON public.member_balance_snapshots TO service_role;
ALTER TABLE public.member_balance_snapshots ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.member_balance_snapshots IS 'Daily read-only balance snapshot per active wallet link, taken at the hour of day the link was made. Server-written only; public sees only the platform total via platform_balance_total().';

CREATE TABLE public.balance_snapshot_lease (
  id int PRIMARY KEY CHECK (id = 1),
  held_until timestamptz NOT NULL DEFAULT 'epoch'
);
INSERT INTO public.balance_snapshot_lease (id) VALUES (1);
GRANT ALL ON public.balance_snapshot_lease TO service_role;
ALTER TABLE public.balance_snapshot_lease ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.take_balance_snapshot_lease(p_seconds int)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH u AS (
    UPDATE public.balance_snapshot_lease SET held_until = now() + make_interval(secs => p_seconds)
    WHERE id = 1 AND held_until < now() RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u);
$$;
CREATE OR REPLACE FUNCTION public.release_balance_snapshot_lease()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.balance_snapshot_lease SET held_until = 'epoch' WHERE id = 1;
$$;
REVOKE ALL ON FUNCTION public.take_balance_snapshot_lease(int) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_balance_snapshot_lease() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.take_balance_snapshot_lease(int) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_balance_snapshot_lease() TO service_role;

-- Links due now: hour of day they were linked has come round and none taken today, or none in 25h (catch-up / new links).
CREATE OR REPLACE FUNCTION public.links_due_balance_snapshot(p_limit int)
RETURNS TABLE (link_id uuid, user_id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT l.id, l.user_id FROM public.hme_links l
  LEFT JOIN LATERAL (
    SELECT s.taken_at, s.snap_date FROM public.member_balance_snapshots s
    WHERE s.link_id = l.id ORDER BY s.taken_at DESC LIMIT 1) last ON true
  WHERE l.status = 'active'
    AND (last.taken_at IS NULL
      OR last.taken_at < now() - interval '25 hours'
      OR (extract(hour FROM l.created_at AT TIME ZONE 'UTC') <= extract(hour FROM now() AT TIME ZONE 'UTC')
          AND last.snap_date < (now() AT TIME ZONE 'UTC')::date))
  ORDER BY last.taken_at NULLS FIRST
  LIMIT greatest(1, least(p_limit, 100));
$$;
REVOKE ALL ON FUNCTION public.links_due_balance_snapshot(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.links_due_balance_snapshot(int) TO service_role;

-- Public figure: sum of each active link's latest snapshot from the last 48 hours. Totals only.
CREATE OR REPLACE FUNCTION public.platform_balance_total()
RETURNS TABLE (usd_total numeric, wallets int, as_of timestamptz) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(sum(x.usd_total), 0), count(*)::int, max(x.taken_at)
  FROM public.hme_links l
  JOIN LATERAL (
    SELECT s.usd_total, s.taken_at FROM public.member_balance_snapshots s
    WHERE s.link_id = l.id AND s.taken_at > now() - interval '48 hours'
    ORDER BY s.taken_at DESC LIMIT 1) x ON true
  WHERE l.status = 'active';
$$;
REVOKE ALL ON FUNCTION public.platform_balance_total() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.platform_balance_total() TO anon, authenticated, service_role;