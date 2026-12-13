-- LR1 remainder: prepared for independent review; not a migration and not applied.
-- Real route/member identifiers are supplied privately at invocation, never embedded here.
-- Install atomically with a runner that stops on any error.
BEGIN;

CREATE FUNCTION public.admin_reconcile_legacy_failed_route(_id uuid, _member uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result jsonb;
BEGIN
  IF _id IS NULL OR _member IS NULL THEN
    RAISE EXCEPTION 'Route and member are required';
  END IF;

  -- Serialize with route creation and lock the exact historical row before certifying it.
  PERFORM pg_advisory_xact_lock(hashtext('swap_send:' || _member::text));
  PERFORM 1 FROM public.tsd_routes r
  WHERE r.id = _id AND r.user_id = _member
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Legacy route is not eligible for failed-route reconciliation';
  END IF;

  -- This certifies a terminal, artifact-free historical stop. It does not reopen it,
  -- release a hold, change an approval or child, invent finality, or move coins.
  UPDATE public.tsd_routes r
  SET working_until = NULL,
      checked_at = now(),
      updated_at = now(),
      error = CASE
        WHEN r.error LIKE 'Review complete: no recorded payment artifacts or active reserves were found.%' THEN r.error
        ELSE 'Review complete: no recorded payment artifacts or active reserves were found. No resend, refund, or balance adjustment is warranted by the reviewed evidence. Original stop: '
          || COALESCE(NULLIF(r.error, ''), 'No original error recorded.')
      END
  WHERE r.id = _id
    AND r.user_id = _member
    AND r.stage = 'failed'
    AND r.approval_origin = 'legacy'
    AND r.parent_id IS NULL
    AND r.ai_move_id IS NULL
    AND r.approval_id IS NULL
    AND r.authorized_at IS NULL
    AND r.revision_approval_id IS NULL
    AND r.revision_authorized_at IS NULL
    AND r.approved_fresh_out IS NULL
    AND r.fresh_out IS NULL
    AND r.tsd_txid IS NULL AND r.tsd_raw IS NULL
    AND r.usdc_txid IS NULL AND r.usdc_raw IS NULL AND r.usdc_nonce IS NULL
    AND r.payment_rebroadcast_at IS NULL
    AND r.bridge_out_txid IS NULL
    AND r.swap_send_id IS NULL
    AND r.gas_txid IS NULL AND r.gas_confirmed_at IS NULL
    AND r.usdc_amount IS NULL AND r.amount_out IS NULL
    AND r.input_final_at IS NULL AND r.usdc_final_at IS NULL AND r.child_final_at IS NULL
    AND r.fee_eth_hold = 0 AND r.fee_txc_hold = 0
    AND (r.working_until IS NULL OR r.working_until <= clock_timestamp())
    AND NOT EXISTS (
      SELECT 1 FROM public.send_approvals a
      WHERE a.ref_id = r.id
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.gas_topups g
      WHERE g.route_id = r.id
        AND (g.status <> 'failed' OR g.txid IS NOT NULL)
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.swap_sends s
      WHERE s.parent_id = r.id
        AND (s.status <> 'failed'
             OR s.txid IS NOT NULL OR s.approve_txid IS NOT NULL
             OR s.reset_txid IS NOT NULL OR s.out_txid IS NOT NULL
             OR s.approval_id IS NOT NULL
             OR s.signing_token IS NOT NULL
             OR s.signing_until > clock_timestamp()
             OR s.parent_working_until > clock_timestamp()
             OR EXISTS (SELECT 1 FROM public.swap_payment_evidence e WHERE e.swap_id = s.id)
             OR EXISTS (SELECT 1 FROM public.send_approvals a WHERE a.ref_id = s.id))
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.asset_capacity_holds h
      WHERE h.released_at IS NULL
        AND ((h.owner_kind = 'tsd_route' AND h.owner_id = r.id)
          OR (h.owner_kind = 'swap_send' AND EXISTS (
            SELECT 1 FROM public.swap_sends s WHERE s.parent_id = r.id AND s.id = h.owner_id
          )))
    )
  RETURNING jsonb_build_object('id', r.id, 'user_id', r.user_id, 'stage', r.stage) INTO result;

  IF result IS NULL THEN
    RAISE EXCEPTION 'Legacy route is not eligible for failed-route reconciliation';
  END IF;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_reconcile_legacy_failed_route(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reconcile_legacy_failed_route(uuid, uuid) TO service_role;

COMMENT ON FUNCTION public.admin_reconcile_legacy_failed_route(uuid, uuid) IS
  'LR1 remainder only: certify an already-failed legacy route with no route/child payment evidence, approval, live worker or active reserve. Preserves the original stop reason; moves no coins. Identifiers supplied privately at invocation.';

COMMIT;
