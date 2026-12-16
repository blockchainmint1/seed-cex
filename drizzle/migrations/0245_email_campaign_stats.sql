CREATE FUNCTION public.email_campaign_stats(_ids uuid[])
RETURNS TABLE (campaign_id uuid, total bigint, sent bigint, failed bigint, waiting bigint, interrupted bigint, skipped bigint, clicks bigint, clickers bigint)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT m.campaign_id, count(*),
    count(*) FILTER (WHERE m.status = 'sent'), count(*) FILTER (WHERE m.status = 'failed'),
    count(*) FILTER (WHERE m.status = 'queued'), count(*) FILTER (WHERE m.status = 'sending'),
    count(*) FILTER (WHERE m.status = 'skipped'),
    coalesce(sum(m.click_count), 0)::bigint, count(*) FILTER (WHERE m.click_count > 0)
  FROM public.email_messages m WHERE m.campaign_id = ANY(_ids) GROUP BY m.campaign_id;
$$;
REVOKE ALL ON FUNCTION public.email_campaign_stats(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_campaign_stats(uuid[]) TO service_role;