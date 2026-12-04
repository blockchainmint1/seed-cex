CREATE OR REPLACE FUNCTION public.transition_trade_issue_action(_trade uuid, _token uuid, _status text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.trades%ROWTYPE; next_status public.trades.status%TYPE;
BEGIN
  SELECT * INTO t FROM public.trades WHERE id = _trade FOR UPDATE;
  IF NOT FOUND OR t.issue_action_token IS DISTINCT FROM _token OR _token IS NULL OR t.issue_action_until IS NULL OR t.issue_action_until <= now() OR t.status <> 'disputed' THEN RETURN false; END IF;
  IF _status = 'both_funded' THEN
    IF t.settle_started_at IS NULL THEN RETURN false; END IF;
  ELSIF _status = 'timed_out' THEN
    IF EXISTS (SELECT 1 FROM public.escrows WHERE trade_id = _trade AND release_txid IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.send_approvals WHERE purpose = 'trade_leg' AND ref_id = _trade AND txid IS NOT NULL) THEN RETURN false; END IF;
  ELSE RETURN false;
  END IF;
  next_status := _status;
  UPDATE public.trades SET status = next_status WHERE id = _trade;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.transition_trade_issue_action(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_trade_issue_action(uuid, uuid, text) TO service_role;