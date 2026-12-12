-- The route and its own fee snapshot are committed before any owner request.
CREATE FUNCTION public.reserve_tsd_with_holds(_args jsonb,_fee_eth numeric,_fee_txc numeric,_ai_move uuid DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE rid uuid;
BEGIN
 IF _fee_eth IS NULL OR _fee_txc IS NULL OR _fee_eth<0 OR _fee_txc<0 THEN RAISE EXCEPTION 'Invalid route fee budget'; END IF;
 IF _ai_move IS NOT NULL THEN rid:=public.reserve_ai_tsd_route(_ai_move,_args);
 ELSE rid:=public.reserve_tsd_route((_args->>'_user_id')::uuid,(_args->>'_link_id')::uuid,_args->>'_direction',_args->>'_coin',_args->>'_coin_asset',
  (_args->>'_amount_in')::numeric,(_args->>'_amount_usd')::numeric,(_args->>'_shown_usdc')::numeric,(_args->>'_shown_out')::numeric,(_args->>'_bridge_fee_bps')::integer,
  _args->>'_txc_address',_args->>'_evm_address',_args->>'_coin_address',(_args->>'_per_swap_max_usd')::numeric,(_args->>'_daily_max_usd')::numeric,_args->>'_protocol',(_args->>'_parent_id')::uuid);
 END IF;
 UPDATE public.tsd_routes SET fee_eth_hold=_fee_eth,fee_txc_hold=_fee_txc WHERE id=rid AND stage='reserved' AND authorized_at IS NULL AND approval_id IS NULL;
 RETURN rid;
END $$;
REVOKE ALL ON FUNCTION public.reserve_tsd_with_holds(jsonb,numeric,numeric,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_tsd_with_holds(jsonb,numeric,numeric,uuid) TO service_role;
