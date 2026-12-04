ALTER TABLE public.trades ADD COLUMN IF NOT EXISTS issue_action_token uuid;
ALTER TABLE public.trades ADD COLUMN IF NOT EXISTS issue_action_until timestamptz;
COMMENT ON COLUMN public.trades.issue_action_token IS 'TI3: owner token for one staff issue action; not a payment or approval';
COMMENT ON COLUMN public.trades.issue_action_until IS 'TI3: ten-minute staff action lease; mutations are fenced by the current token';

CREATE OR REPLACE FUNCTION public.claim_trade_issue_action(_trade uuid, _token uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _token IS NULL THEN RETURN false; END IF;
  UPDATE public.trades SET issue_action_token = _token, issue_action_until = now() + interval '10 minutes'
  WHERE id = _trade AND status = 'disputed' AND (issue_action_token IS NULL OR issue_action_until < now());
  RETURN FOUND;
END; $$;

CREATE OR REPLACE FUNCTION public.release_trade_issue_action(_trade uuid, _token uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.trades SET issue_action_token = NULL, issue_action_until = NULL WHERE id = _trade AND issue_action_token = _token;
$$;

CREATE OR REPLACE FUNCTION public.transition_trade_issue_action(_trade uuid, _token uuid, _status text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.trades%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.trades WHERE id = _trade FOR UPDATE;
  IF NOT FOUND OR t.issue_action_token IS DISTINCT FROM _token OR _token IS NULL OR t.issue_action_until <= now() OR t.status <> 'disputed' THEN RETURN false; END IF;
  IF _status = 'both_funded' THEN
    IF t.settle_started_at IS NULL THEN RETURN false; END IF;
  ELSIF _status = 'timed_out' THEN
    IF EXISTS (SELECT 1 FROM public.escrows WHERE trade_id = _trade AND release_txid IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.send_approvals WHERE purpose = 'trade_leg' AND ref_id = _trade AND txid IS NOT NULL) THEN RETURN false; END IF;
  ELSE RETURN false;
  END IF;
  UPDATE public.trades SET status = _status WHERE id = _trade;
  RETURN true;
END; $$;

CREATE OR REPLACE FUNCTION public.cancel_trade_issue_approval(_trade uuid, _token uuid, _approval uuid, _why text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.trades%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.trades WHERE id = _trade FOR UPDATE;
  IF NOT FOUND OR _token IS NULL OR t.issue_action_token IS DISTINCT FROM _token OR t.status NOT IN ('disputed', 'timed_out') THEN RETURN false; END IF;
  UPDATE public.send_approvals SET status = 'cancelled', decided_at = now(), error = left(_why, 500)
  WHERE id = _approval AND purpose = 'trade_leg' AND ref_id = _trade AND status IN ('pending', 'approved') AND txid IS NULL;
  RETURN FOUND;
END; $$;

REVOKE ALL ON FUNCTION public.claim_trade_issue_action(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_trade_issue_action(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.transition_trade_issue_action(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_trade_issue_approval(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_trade_issue_action(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_trade_issue_action(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.transition_trade_issue_action(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_trade_issue_approval(uuid, uuid, uuid, text) TO service_role;