-- QA-0121: a staff-cancelled unsigned trade must not abandon its escrow reservations.
-- Install only after independent review via the database migration tool, byte for byte.

-- Every sender claims through the same parent-trade -> escrow lock order as cancellation.
-- A sender prepared before cancellation cannot take a fresh claim after the trade ends.
CREATE FUNCTION public.claim_escrow_for_send(_escrow uuid, _claim timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _trade_id uuid; t public.trades%ROWTYPE; e public.escrows%ROWTYPE;
BEGIN
  IF _claim IS NULL THEN RETURN false; END IF;
  SELECT trade_id INTO _trade_id FROM public.escrows WHERE id = _escrow;
  IF NOT FOUND OR _trade_id IS NULL THEN RETURN false; END IF;
  SELECT * INTO t FROM public.trades WHERE id = _trade_id FOR UPDATE;
  IF NOT FOUND OR t.settle_started_at IS NULL OR t.status NOT IN ('matched','both_funded','maker_funded','taker_funded') THEN RETURN false; END IF;
  SELECT * INTO e FROM public.escrows WHERE id = _escrow FOR UPDATE;
  IF NOT FOUND OR e.release_txid IS NOT NULL OR (e.claimed_at IS NOT NULL AND e.claimed_at >= now() - interval '10 minutes') THEN RETURN false; END IF;
  UPDATE public.escrows SET claimed_at = _claim WHERE id = _escrow;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.claim_escrow_for_send(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_escrow_for_send(uuid, timestamptz) TO service_role;
COMMENT ON FUNCTION public.claim_escrow_for_send(uuid, timestamptz) IS
  'Claims an escrow only while its parent trade is actively settling. Uses the same parent-then-escrow lock order as unsigned cancellation.';

-- A worker that was paused before reserving cannot recreate holds after cancellation.
-- Trade -> escrow -> capacity is the one lock order shared with call-off.
CREATE FUNCTION public.acquire_escrow_capacity(_user_id uuid, _escrow uuid, _claim timestamptz, _holds jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _trade_id uuid; t public.trades%ROWTYPE; e public.escrows%ROWTYPE;
BEGIN
  IF _user_id IS NULL OR _claim IS NULL THEN RAISE EXCEPTION 'Invalid escrow capacity claim'; END IF;
  SELECT trade_id INTO _trade_id FROM public.escrows WHERE id = _escrow;
  IF NOT FOUND OR _trade_id IS NULL THEN RAISE EXCEPTION 'Escrow capacity ownership ended'; END IF;
  SELECT * INTO t FROM public.trades WHERE id = _trade_id FOR UPDATE;
  IF NOT FOUND OR t.settle_started_at IS NULL OR t.status NOT IN ('matched','both_funded','maker_funded','taker_funded')
    OR (t.maker_id IS DISTINCT FROM _user_id AND t.taker_id IS DISTINCT FROM _user_id) THEN RAISE EXCEPTION 'Escrow capacity ownership ended'; END IF;
  SELECT * INTO e FROM public.escrows WHERE id = _escrow FOR UPDATE;
  IF NOT FOUND OR e.claimed_at IS DISTINCT FROM _claim OR e.release_txid IS NOT NULL THEN RAISE EXCEPTION 'Escrow capacity ownership ended'; END IF;
  RETURN public.acquire_asset_capacity(_user_id, 'escrow', _escrow, _holds);
END; $$;
REVOKE ALL ON FUNCTION public.acquire_escrow_capacity(uuid, uuid, timestamptz, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_escrow_capacity(uuid, uuid, timestamptz, jsonb) TO service_role;
COMMENT ON FUNCTION public.acquire_escrow_capacity(uuid, uuid, timestamptz, jsonb) IS
  'Atomically proves active settlement and exact worker claim before acquiring escrow principal/fee holds.';

CREATE OR REPLACE FUNCTION public.transition_trade_issue_action(_trade uuid, _token uuid, _status text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.trades%ROWTYPE; next_status public.trades.status%TYPE; e RECORD;
BEGIN
  SELECT * INTO t FROM public.trades WHERE id = _trade FOR UPDATE;
  IF NOT FOUND OR t.issue_action_token IS DISTINCT FROM _token OR _token IS NULL OR t.issue_action_until IS NULL OR t.issue_action_until <= now() OR t.status <> 'disputed' THEN RETURN false; END IF;
  IF _status = 'both_funded' THEN
    IF t.settle_started_at IS NULL THEN RETURN false; END IF;
  ELSIF _status = 'timed_out' THEN
    -- Serialize with saveSignedEscrow. If signed evidence wins first, cancellation fails.
    -- If cancellation wins, the old claim no longer matches and no broadcast may follow.
    PERFORM 1 FROM public.escrows WHERE trade_id = _trade ORDER BY id FOR UPDATE;
    IF (SELECT count(*) FROM public.escrows WHERE trade_id = _trade) <> 2 THEN RETURN false; END IF;
    IF EXISTS (SELECT 1 FROM public.escrows WHERE trade_id = _trade AND (funded_amount IS DISTINCT FROM 0 OR release_txid IS NOT NULL OR sent_raw IS NOT NULL OR sent_at IS NOT NULL OR funding_txid IS NOT NULL OR confirmed_at IS NOT NULL))
      OR EXISTS (SELECT 1 FROM public.send_approvals WHERE purpose = 'trade_leg' AND ref_id = _trade AND txid IS NOT NULL) THEN RETURN false; END IF;
    UPDATE public.escrows SET claimed_at = NULL WHERE trade_id = _trade;
    FOR e IN SELECT id FROM public.escrows WHERE trade_id = _trade ORDER BY id LOOP
      PERFORM public.release_asset_capacity('escrow', e.id, 'Unsigned trade called off');
    END LOOP;
  ELSE RETURN false;
  END IF;
  next_status := _status;
  UPDATE public.trades SET status = next_status WHERE id = _trade;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.transition_trade_issue_action(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_trade_issue_action(uuid, uuid, text) TO service_role;
COMMENT ON FUNCTION public.transition_trade_issue_action(uuid, uuid, text) IS
  'Fenced staff transition. Unsigned cancellation locks all payment evidence, fences late signers and releases only that trade''s escrow capacity in the same transaction.';

-- Existing already-cancelled rows need a separate, explicit reconciliation; the transition above
-- handles only new disputed -> timed_out actions. Identifiers stay private at invocation.
CREATE FUNCTION public.admin_release_unsigned_escrow_capacity(_trade uuid, _member uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.trades%ROWTYPE; e RECORD;
BEGIN
  SELECT * INTO t FROM public.trades WHERE id = _trade FOR UPDATE;
  IF NOT FOUND OR t.status <> 'timed_out' OR _member IS NULL
    OR (t.maker_id IS DISTINCT FROM _member AND t.taker_id IS DISTINCT FROM _member) THEN RETURN false; END IF;
  PERFORM 1 FROM public.escrows WHERE trade_id = _trade ORDER BY id FOR UPDATE;
  IF (SELECT count(*) FROM public.escrows WHERE trade_id = _trade) <> 2 THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.escrows WHERE trade_id = _trade AND (claimed_at IS NOT NULL OR funded_amount IS DISTINCT FROM 0 OR release_txid IS NOT NULL OR sent_raw IS NOT NULL OR sent_at IS NOT NULL OR funding_txid IS NOT NULL OR confirmed_at IS NOT NULL))
    OR EXISTS (SELECT 1 FROM public.send_approvals WHERE purpose = 'trade_leg' AND ref_id = _trade AND txid IS NOT NULL) THEN RETURN false; END IF;
  FOR e IN SELECT id FROM public.escrows WHERE trade_id = _trade ORDER BY id LOOP
    PERFORM public.release_asset_capacity('escrow', e.id, 'Unsigned cancelled trade reconciled');
  END LOOP;
  RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.admin_release_unsigned_escrow_capacity(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_release_unsigned_escrow_capacity(uuid, uuid) TO service_role;
COMMENT ON FUNCTION public.admin_release_unsigned_escrow_capacity(uuid, uuid) IS
  'QA-0121 private reconciliation for an already-cancelled trade. Releases its escrow holds only with no payment evidence and no live claim; never changes trade status or sends coins.';
