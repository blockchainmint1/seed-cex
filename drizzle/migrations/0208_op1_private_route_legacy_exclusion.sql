CREATE OR REPLACE FUNCTION public.admin_close_unsigned_route(_id uuid, _member uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result jsonb;
BEGIN
  UPDATE public.tsd_routes r
  SET stage = 'failed',
      working_until = NULL,
      error = 'Team review: no payment or signed artifact exists. The unused bridge order was left to expire; no replacement was sent.',
      updated_at = now(),
      checked_at = now()
  WHERE r.id = _id
    AND r.user_id = _member
    AND r.stage = 'sending_tsd'
    AND r.approval_origin <> 'legacy'
    AND r.tsd_txid IS NULL AND r.tsd_raw IS NULL
    AND r.usdc_txid IS NULL AND r.usdc_raw IS NULL
    AND r.gas_txid IS NULL AND r.swap_send_id IS NULL
    AND (r.working_until IS NULL OR r.working_until <= clock_timestamp())
    AND NOT EXISTS (
      SELECT 1 FROM public.swap_sends s
      WHERE s.parent_id = r.id
        AND (s.txid IS NOT NULL OR s.approve_txid IS NOT NULL OR s.reset_txid IS NOT NULL
             OR s.signing_until > clock_timestamp()
             OR EXISTS (SELECT 1 FROM public.swap_payment_evidence e WHERE e.swap_id = s.id))
    )
  RETURNING jsonb_build_object('id', r.id, 'user_id', r.user_id, 'stage', r.stage) INTO result;

  IF result IS NULL THEN
    RAISE EXCEPTION 'Route is not eligible for unsigned closure';
  END IF;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_close_unsigned_route(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_close_unsigned_route(uuid, uuid) TO service_role;

COMMENT ON FUNCTION public.admin_close_unsigned_route(uuid, uuid) IS
  'OP1 closure B only: non-legacy unsigned sending_tsd route with no route or child artifacts and no live worker or signer. Identifiers are supplied privately at invocation.';
