CREATE OR REPLACE FUNCTION public.reserve_p2p_mirror_route(
 _trade uuid,_approval uuid,_amount_in numeric,_shown_out numeric,_bridge_fee_bps integer,_fee_txc numeric,_capacity jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $function$
DECLARE
 t public.p2p_trades; a public.send_approvals; r public.tsd_routes; rid uuid;
BEGIN
 IF NOT (COALESCE(_amount_in,0)>0) OR NOT (COALESCE(_shown_out,0)>0) OR _bridge_fee_bps<0 OR _bridge_fee_bps>100 OR NOT (COALESCE(_fee_txc,0)>0) OR jsonb_typeof(_capacity) IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'Invalid mirrored conversion terms';
 END IF;
 SELECT * INTO t FROM public.p2p_trades WHERE id=_trade FOR UPDATE;
 IF NOT FOUND OR t.asset<>'USDC' OR t.reserve_asset<>'TSD' OR t.status NOT IN ('open','paid','disputed') THEN RAISE EXCEPTION 'This mirrored trade cannot start conversion'; END IF;
 IF _amount_in>t.reserve_amount OR _shown_out<>t.crypto_amount THEN RAISE EXCEPTION 'The conversion exceeds the approved TSD cushion or changes the USDC payout'; END IF;
 SELECT * INTO a FROM public.send_approvals WHERE id=_approval FOR UPDATE;
 IF NOT FOUND OR a.status<>'used' OR a.used_at IS NULL OR NOT public.p2p_mirror_approval_matches(t,a) THEN RAISE EXCEPTION 'The mirrored sale has no matching consumed owner approval'; END IF;
 IF t.conversion_route_id IS NOT NULL THEN
  SELECT * INTO r FROM public.tsd_routes WHERE id=t.conversion_route_id;
  IF NOT FOUND OR r.parent_id<>t.id OR r.approval_origin<>'p2p_mirror' OR r.approval_id<>a.id OR r.amount_in<>_amount_in OR r.shown_out<>_shown_out OR r.bridge_fee_bps<>_bridge_fee_bps THEN
   RAISE EXCEPTION 'The existing conversion has different immutable terms';
  END IF;
  RETURN r.id;
 END IF;
 INSERT INTO public.tsd_routes(
  user_id,link_id,direction,coin,coin_asset,amount_in,amount_usd,shown_usdc,shown_out,bridge_fee_bps,
  txc_address,evm_address,coin_address,protocol,parent_id,approval_origin,approval_id,fee_eth_hold,fee_txc_hold,fee_hold_initialized_at
 ) VALUES(
  t.seller_id,a.link_id,'buy','USDC','ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48',_amount_in,_amount_in,_shown_out,_shown_out,_bridge_fee_bps,
  a.meta->>'txc_address',a.from_address,a.from_address,'thorchain',t.id,'p2p_mirror',a.id,0,_fee_txc,transaction_timestamp()
 ) RETURNING id INTO rid;
 UPDATE public.p2p_trades SET conversion_route_id=rid WHERE id=t.id;
 PERFORM public.acquire_asset_capacity(t.seller_id,'tsd_route',rid,_capacity);
 RETURN rid;
END $function$;
REVOKE ALL ON FUNCTION public.reserve_p2p_mirror_route(uuid,uuid,numeric,numeric,integer,numeric,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_p2p_mirror_route(uuid,uuid,numeric,numeric,integer,numeric,jsonb) TO service_role;