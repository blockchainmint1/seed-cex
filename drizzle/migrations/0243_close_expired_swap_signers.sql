CREATE FUNCTION public.close_expired_swap_signers(_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  ids uuid[];
  closed integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('swap_send:' || _user_id::text));

  -- Lock first: record_swap_payment_core and assign_swap_signer take the same row lock,
  -- so the UPDATE below (a fresh statement) sees every piece of evidence already committed.
  SELECT array_agg(x.id) INTO ids FROM (
    SELECT s.id FROM public.swap_sends s
    WHERE s.user_id = _user_id
      AND s.status = 'signing'
      AND s.signing_token IS NOT NULL
      AND s.signing_until IS NOT NULL
      AND s.signing_until <= clock_timestamp() - interval '5 minutes'
    ORDER BY s.id
    FOR UPDATE
  ) x;
  IF ids IS NULL THEN RETURN 0; END IF;

  UPDATE public.swap_sends s
     SET status = CASE WHEN s.txid IS NULL AND s.approve_txid IS NULL AND s.reset_txid IS NULL
                         AND NOT EXISTS (SELECT 1 FROM public.swap_payment_evidence e WHERE e.swap_id = s.id)
                       THEN 'failed' ELSE 'unknown' END,
         error = COALESCE(s.error, CASE WHEN s.txid IS NULL AND s.approve_txid IS NULL AND s.reset_txid IS NULL
                         AND NOT EXISTS (SELECT 1 FROM public.swap_payment_evidence e WHERE e.swap_id = s.id)
                       THEN 'The payment step stopped before anything was signed or sent. Nothing left your pocket.'
                       ELSE 'Send did not finish; checked by hand' END),
         updated_at = now()
   WHERE s.id = ANY(ids)
     AND s.status = 'signing'
     AND s.signing_until <= clock_timestamp() - interval '5 minutes';
  GET DIAGNOSTICS closed = ROW_COUNT;
  RETURN closed;
END;
$$;

REVOKE ALL ON FUNCTION public.close_expired_swap_signers(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_expired_swap_signers(uuid) TO service_role;

COMMENT ON FUNCTION public.close_expired_swap_signers(uuid) IS
  'SS1: closes a member''s swap steps whose owned signer lease ended over 5 minutes ago. Artifact-free -> failed; any hash or evidence -> unknown (held). Same rule as the sweep inside reserve_swap_send; never sends, releases or alters evidence.';