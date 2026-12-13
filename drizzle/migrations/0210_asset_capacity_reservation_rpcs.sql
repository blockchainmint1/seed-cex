CREATE FUNCTION public.assert_tsd_child_capacity(_route_id uuid,_asset text,_source_address text,_amount numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE held numeric;
BEGIN
 IF _amount IS NULL OR _amount<=0 OR _amount='NaN' THEN RAISE EXCEPTION 'Invalid TSD child capacity'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('capacity:'||(SELECT user_id FROM public.tsd_routes WHERE id=_route_id)::text||':'||upper(_asset)||':'||_source_address));
 SELECT COALESCE(sum(amount),0) INTO held FROM public.asset_capacity_holds WHERE owner_kind='tsd_route' AND owner_id=_route_id
  AND asset=upper(_asset) AND source_address=_source_address AND released_at IS NULL;
 IF held<_amount THEN RAISE EXCEPTION 'The parent TSD swap has not reserved these coins. Nothing was sent.'; END IF;
END $$;

CREATE FUNCTION public.acquire_swap_reservation_capacity(_swap_id uuid,_args jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s public.swap_sends; parent uuid;
BEGIN
 SELECT * INTO s FROM public.swap_sends WHERE id=_swap_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Swap reservation not found'; END IF;
 SELECT r.id INTO parent FROM public.tsd_routes r WHERE r.id=s.parent_id AND r.user_id=s.user_id;
 IF FOUND THEN
  PERFORM public.assert_tsd_child_capacity(parent,s.from_asset,s.from_address,s.amount_in);
  RETURN;
 END IF;
 IF jsonb_typeof(_args->'_capacity') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Missing fenced swap capacity'; END IF;
 PERFORM public.acquire_asset_capacity(s.user_id,'swap_send',s.id,_args->'_capacity');
END $$;

CREATE FUNCTION public.reserve_swap_send_capacity(_args jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE rid uuid;
BEGIN
 rid:=public.reserve_swap_send((_args->>'_user_id')::uuid,(_args->>'_link_id')::uuid,_args->>'_protocol',_args->>'_pocket',_args->>'_from_asset',_args->>'_to_asset',
 (_args->>'_amount_in')::numeric,(_args->>'_amount_usd')::numeric,(_args->>'_expected_out')::numeric,(_args->>'_min_out')::numeric,
 _args->>'_from_address',_args->>'_destination',_args->>'_vault',_args->>'_router',_args->>'_memo',(_args->>'_per_swap_max_usd')::numeric,(_args->>'_daily_max_usd')::numeric,(_args->>'_route_id')::uuid);
 PERFORM public.acquire_swap_reservation_capacity(rid,_args);
 RETURN public.assign_swap_signer(rid);
END $$;

CREATE FUNCTION public.reserve_approved_swap_capacity(_approval uuid,_args jsonb,_meta jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE reserved jsonb;
BEGIN
 reserved:=public.reserve_approved_swap(_approval,_args,_meta);
 IF (reserved->>'created')::boolean THEN
  PERFORM public.acquire_swap_reservation_capacity((reserved->>'id')::uuid,_args);
  RETURN public.assign_swap_signer((reserved->>'id')::uuid);
 END IF;
 RETURN reserved;
END $$;

CREATE OR REPLACE FUNCTION public.reserve_tsd_with_holds(_args jsonb,_fee_eth numeric,_fee_txc numeric,_ai_move uuid DEFAULT NULL,_capacity jsonb DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE rid uuid;
BEGIN
 IF _fee_eth IS NULL OR _fee_txc IS NULL OR _fee_eth<0 OR _fee_txc<0 OR jsonb_typeof(_capacity) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid route fee budget or capacity'; END IF;
 IF _ai_move IS NOT NULL THEN rid:=public.reserve_ai_tsd_route(_ai_move,_args);
 ELSE rid:=public.reserve_tsd_route((_args->>'_user_id')::uuid,(_args->>'_link_id')::uuid,_args->>'_direction',_args->>'_coin',_args->>'_coin_asset',
  (_args->>'_amount_in')::numeric,(_args->>'_amount_usd')::numeric,(_args->>'_shown_usdc')::numeric,(_args->>'_shown_out')::numeric,(_args->>'_bridge_fee_bps')::integer,
  _args->>'_txc_address',_args->>'_evm_address',_args->>'_coin_address',(_args->>'_per_swap_max_usd')::numeric,(_args->>'_daily_max_usd')::numeric,_args->>'_protocol',(_args->>'_parent_id')::uuid);
 END IF;
 UPDATE public.tsd_routes SET fee_eth_hold=_fee_eth,fee_txc_hold=_fee_txc,fee_hold_initialized_at=transaction_timestamp() WHERE id=rid AND fee_hold_initialized_at IS NULL AND created_at=transaction_timestamp() AND stage='reserved' AND authorized_at IS NULL;
 IF NOT EXISTS(SELECT 1 FROM public.tsd_routes WHERE id=rid AND fee_hold_initialized_at IS NOT NULL) THEN RAISE EXCEPTION 'Historical fee snapshot missing; monitoring only'; END IF;
 PERFORM public.acquire_asset_capacity((_args->>'_user_id')::uuid,'tsd_route',rid,_capacity);
 RETURN rid;
END $$;

REVOKE ALL ON FUNCTION public.assert_tsd_child_capacity(uuid,text,text,numeric),public.acquire_swap_reservation_capacity(uuid,jsonb),public.reserve_swap_send_capacity(jsonb),public.reserve_approved_swap_capacity(uuid,jsonb,jsonb),public.reserve_tsd_with_holds(jsonb,numeric,numeric,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.assert_tsd_child_capacity(uuid,text,text,numeric),public.acquire_swap_reservation_capacity(uuid,jsonb),public.reserve_swap_send_capacity(jsonb),public.reserve_approved_swap_capacity(uuid,jsonb,jsonb),public.reserve_tsd_with_holds(jsonb,numeric,numeric,uuid,jsonb) TO service_role;
