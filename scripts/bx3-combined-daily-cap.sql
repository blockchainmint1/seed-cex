-- BX3: one combined 24-hour dollar total per member for THORChain/Maya swaps, TSD routes and EVM bridges.
-- Every caller holds the per-member swap_send advisory lock, so concurrent starts across engines serialize.
CREATE OR REPLACE FUNCTION public.swap_daily_used_usd(_user_id uuid,_exclude_route uuid) RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT COALESCE(SUM(amount_usd),0) FROM(
  SELECT amount_usd FROM public.swap_sends WHERE user_id=_user_id AND status<>'failed' AND created_at>now()-interval '24 hours'
  UNION ALL SELECT amount_usd FROM public.tsd_routes WHERE user_id=_user_id AND stage<>'failed' AND swap_send_id IS NULL AND (_exclude_route IS NULL OR id<>_exclude_route) AND created_at>now()-interval '24 hours'
  UNION ALL SELECT amount_usd FROM public.evm_bridge_transfers WHERE user_id=_user_id AND status NOT IN ('failed','declined','expired','cancelled') AND created_at>now()-interval '24 hours')u
$$;
REVOKE ALL ON FUNCTION public.swap_daily_used_usd(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.swap_daily_used_usd(uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.reserve_swap_send(_user_id uuid, _link_id uuid, _protocol text, _pocket text, _from_asset text, _to_asset text, _amount_in numeric, _amount_usd numeric, _expected_out numeric, _min_out numeric, _from_address text, _destination text, _vault text, _router text, _memo text, _per_swap_max_usd numeric, _daily_max_usd numeric, _route_id uuid DEFAULT NULL)
  RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _used numeric;
  _id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('swap_send:' || _user_id::text));

  UPDATE public.swap_sends
     SET status = CASE WHEN txid IS NULL AND approve_txid IS NULL AND reset_txid IS NULL AND NOT EXISTS(SELECT 1 FROM public.swap_payment_evidence e WHERE e.swap_id=swap_sends.id) THEN 'failed' ELSE 'unknown' END,
         error = COALESCE(error, 'Send did not finish; checked by hand'),
         updated_at = now()
   WHERE user_id = _user_id AND status = 'signing' AND ((signing_token IS NULL AND created_at < now() - interval '10 minutes') OR (signing_token IS NOT NULL AND signing_until<=clock_timestamp()));

  IF EXISTS (SELECT 1 FROM public.swap_sends WHERE user_id = _user_id AND pocket = _pocket AND status = 'signing') THEN
    RAISE EXCEPTION 'Another swap from this pocket is still being sent. Wait a minute and try again.';
  END IF;

  -- HC1: a leg that names a parent swap must name a real, approved, in-progress one owned by this member.
  IF _route_id IS NOT NULL AND NOT public.swap_send_parent_live(_user_id, _route_id) THEN
    RAISE EXCEPTION 'This swap step has no approved parent swap. Nothing was sent.';
  END IF;

  IF _amount_usd > _per_swap_max_usd THEN
    RAISE EXCEPTION 'This swap is over the $% per-swap limit.', _per_swap_max_usd;
  END IF;

  _used := public.swap_daily_used_usd(_user_id, _route_id);
  IF _used + _amount_usd > _daily_max_usd THEN
    RAISE EXCEPTION 'This swap would pass the $% daily limit ($% used in the last 24 hours).', _daily_max_usd, round(_used, 2);
  END IF;

  INSERT INTO public.swap_sends (user_id, link_id, protocol, pocket, from_asset, to_asset, amount_in, amount_usd,
    expected_out, min_out, from_address, destination, vault, router, memo, parent_id)
  VALUES (_user_id, _link_id, _protocol, _pocket, _from_asset, _to_asset, _amount_in, _amount_usd,
    _expected_out, _min_out, _from_address, _destination, _vault, _router, _memo, _route_id)
  RETURNING id INTO _id;
  RETURN _id;
END;
$function$;
CREATE OR REPLACE FUNCTION public.reserve_tsd_route(_user_id uuid,_link_id uuid,_direction text,_coin text,_coin_asset text,_amount_in numeric,_amount_usd numeric,_shown_usdc numeric,_shown_out numeric,_bridge_fee_bps integer,_txc_address text,_evm_address text,_coin_address text,_per_swap_max_usd numeric,_daily_max_usd numeric,_protocol text,_parent_id uuid DEFAULT NULL)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _used numeric; _id uuid; _open int; _origin text:='standalone'; _approval uuid; _existing public.tsd_routes;
BEGIN
 IF _protocol NOT IN ('thorchain','maya') THEN RAISE EXCEPTION 'Unknown swap network.'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('swap_send:'||_user_id::text));
 IF _parent_id IS NOT NULL THEN
  SELECT * INTO _existing FROM public.tsd_routes WHERE parent_id=_parent_id;
  IF FOUND THEN
   IF _existing.user_id=_user_id AND _existing.link_id=_link_id AND _existing.direction=_direction AND _existing.coin=_coin
    AND _existing.coin_asset=_coin_asset AND _existing.amount_in=_amount_in AND _existing.shown_usdc=_shown_usdc AND _existing.shown_out=_shown_out
    AND _existing.bridge_fee_bps=_bridge_fee_bps AND _existing.txc_address=_txc_address AND _existing.evm_address=_evm_address AND _existing.coin_address=_coin_address THEN RETURN _existing.id; END IF;
   RAISE EXCEPTION 'This parent already has a different TSD step.';
  END IF;
  SELECT d.approval_id INTO _approval FROM public.dex_swaps d WHERE d.id=_parent_id AND d.user_id=_user_id AND d.link_id=_link_id
   AND d.tsd_side=_direction AND d.status IN ('approved','swapping');
  IF FOUND THEN _origin:='dex';
  ELSE
   SELECT h.approval_id INTO _approval FROM public.hype_chains h WHERE h.id=_parent_id AND h.user_id=_user_id AND h.link_id=_link_id AND h.via='tsd' AND h.status IN ('approved','mid');
   IF FOUND THEN _origin:='hype'; ELSE RAISE EXCEPTION 'This swap is not approved for a TSD step.'; END IF;
  END IF;
 END IF;
 UPDATE public.tsd_routes SET stage='failed',error=COALESCE(error,'Did not start; nothing was sent'),updated_at=now()
  WHERE user_id=_user_id AND stage='reserved' AND authorized_at IS NULL AND tsd_txid IS NULL AND usdc_txid IS NULL AND swap_send_id IS NULL AND created_at<now()-interval '15 minutes';
 IF EXISTS(SELECT 1 FROM public.tsd_routes WHERE user_id=_user_id AND stage NOT IN ('done','refunded','kept_usdc','failed')
   AND ((direction='buy' AND tsd_txid IS NULL AND (CASE WHEN stage='gas_pending' THEN resume_stage ELSE stage END) IN ('reserved','sending_tsd'))
    OR (direction='sell' AND swap_send_id IS NULL AND usdc_txid IS NULL AND (CASE WHEN stage='gas_pending' THEN resume_stage ELSE stage END) IN ('reserved','swapping','minting')))) THEN
  RAISE EXCEPTION 'Your last TSD swap is still sending its first coins. Try again in a minute.';
 END IF;
 SELECT count(*) INTO _open FROM public.tsd_routes WHERE user_id=_user_id AND stage NOT IN ('done','refunded','kept_usdc','failed');
 IF _open>=5 THEN RAISE EXCEPTION 'You already have 5 TSD swaps on their way. Wait for one to finish.'; END IF;
 IF _amount_usd>_per_swap_max_usd THEN RAISE EXCEPTION 'This swap is over the $% per-swap limit.',_per_swap_max_usd; END IF;
 _used:=public.swap_daily_used_usd(_user_id,NULL);
 IF _used+_amount_usd>_daily_max_usd THEN RAISE EXCEPTION 'This swap would pass the $% daily limit ($% used in the last 24 hours).',_daily_max_usd,round(_used,2); END IF;
 INSERT INTO public.tsd_routes(user_id,link_id,direction,coin,coin_asset,amount_in,amount_usd,shown_usdc,shown_out,bridge_fee_bps,txc_address,evm_address,coin_address,protocol,parent_id,approval_origin,approval_id)
 VALUES(_user_id,_link_id,_direction,_coin,_coin_asset,_amount_in,_amount_usd,_shown_usdc,_shown_out,_bridge_fee_bps,_txc_address,_evm_address,_coin_address,_protocol,_parent_id,_origin,_approval) RETURNING id INTO _id;
 RETURN _id;
END $$;
CREATE OR REPLACE FUNCTION public.reserve_evm_bridge(_row jsonb,_per_swap_max_usd numeric,_daily_max_usd numeric) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _user uuid:=(_row->>'user_id')::uuid; _usd numeric:=(_row->>'amount_usd')::numeric; _used numeric; _id uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('swap_send:'||_user::text));
 PERFORM pg_advisory_xact_lock(hashtext('evm_bridge:'||_user::text));
 IF _usd>_per_swap_max_usd THEN RAISE EXCEPTION 'This bridge is over the $% per-swap limit.',_per_swap_max_usd; END IF;
 _used:=public.swap_daily_used_usd(_user,NULL);
 IF _used+_usd>_daily_max_usd THEN RAISE EXCEPTION 'This bridge would pass the $% daily limit ($% used in the last 24 hours).',_daily_max_usd,round(_used,2); END IF;
 INSERT INTO public.evm_bridge_transfers(user_id,link_id,provider,tool,origin_network,destination_network,token_in,token_out,from_address,amount_in,amount_in_units,expected_out_units,min_out_units,shown_out,amount_usd,terms,terms_hash)
 SELECT (_row->>'user_id')::uuid,(_row->>'link_id')::uuid,_row->>'provider',_row->>'tool',_row->>'origin_network',_row->>'destination_network',_row->>'token_in',_row->>'token_out',_row->>'from_address',(_row->>'amount_in')::numeric,_row->>'amount_in_units',_row->>'expected_out_units',_row->>'min_out_units',(_row->>'shown_out')::numeric,_usd,_row->'terms',_row->>'terms_hash' RETURNING id INTO _id;
 RETURN _id;
END $$;
