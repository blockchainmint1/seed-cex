CREATE FUNCTION public.admin_close_legacy_kept_usdc(_id uuid, _member uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result jsonb;
BEGIN
  -- Child swaps that were never signed: no hashes, no evidence, no live signer.
  IF EXISTS (
    SELECT 1 FROM public.swap_sends s
    WHERE s.parent_id = _id
      AND (s.txid IS NOT NULL OR s.approve_txid IS NOT NULL OR s.reset_txid IS NOT NULL OR s.out_txid IS NOT NULL
           OR s.signing_until > clock_timestamp()
           OR EXISTS (SELECT 1 FROM public.swap_payment_evidence e WHERE e.swap_id = s.id))
  ) THEN
    RAISE EXCEPTION 'Legacy route has a signed or live child; not eligible';
  END IF;

  UPDATE public.tsd_routes r
  SET stage = 'kept_usdc',
      working_until = NULL,
      error = 'Owner decision: closed before the coin swap was sent. The USDC paid out by TSD Bridge stays in your own pocket; nothing else was sent.',
      updated_at = now(),
      checked_at = now()
  WHERE r.id = _id
    AND r.user_id = _member
    AND r.approval_origin = 'legacy'
    AND r.direction = 'buy'
    AND r.stage IN ('needs_ok', 'swap_sent')
    AND r.tsd_txid IS NOT NULL
    AND r.bridge_out_txid IS NOT NULL
    AND r.usdc_txid IS NULL AND r.usdc_raw IS NULL
    AND r.gas_txid IS NULL
    AND (r.working_until IS NULL OR r.working_until <= clock_timestamp())
  RETURNING jsonb_build_object('id', r.id, 'stage', r.stage) INTO result;

  IF result IS NULL THEN
    RAISE EXCEPTION 'Legacy route is not eligible for owner closure';
  END IF;

  UPDATE public.swap_sends s
  SET status = 'failed',
      error = 'Owner decision: parent TSD swap closed before this step was signed. Nothing was sent.',
      signing_token = NULL, signing_until = NULL, updated_at = now()
  WHERE s.parent_id = _id AND s.txid IS NULL;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_close_legacy_kept_usdc(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_close_legacy_kept_usdc(uuid, uuid) TO service_role;

COMMENT ON FUNCTION public.admin_close_legacy_kept_usdc(uuid, uuid) IS
  'LR1 owner closure: legacy TSD buy whose TSD was sent and USDC paid out by the bridge, but whose coin swap was never signed. Ends as kept_usdc; moves no coins. Identifiers supplied privately at invocation.';