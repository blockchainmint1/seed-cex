CREATE OR REPLACE FUNCTION public.resume_trade_finish_request(_trade uuid, _approval uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.trades%ROWTYPE; a public.send_approvals%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.trades WHERE id=_trade FOR UPDATE;
  IF NOT FOUND OR t.status <> 'disputed' OR t.settle_started_at IS NULL THEN RETURN false; END IF;
  SELECT * INTO a FROM public.send_approvals WHERE id=_approval FOR UPDATE;
  IF NOT FOUND OR a.purpose <> 'trade_leg' OR a.ref_id <> _trade OR a.status <> 'approved'
    OR a.expires_at <= now() OR a.meta->>'finish_request' IS DISTINCT FROM '1' THEN RETURN false; END IF;
  UPDATE public.trades SET status='both_funded' WHERE id=_trade;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.resume_trade_finish_request(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resume_trade_finish_request(uuid, uuid) TO service_role;