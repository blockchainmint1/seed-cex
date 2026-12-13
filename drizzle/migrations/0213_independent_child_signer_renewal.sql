CREATE OR REPLACE FUNCTION public.assign_swap_signer(_id uuid,_owner uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s public.swap_sends; token uuid; until_at timestamptz:=clock_timestamp()+interval '2 minutes'; parent_until timestamptz; created boolean:=false;
BEGIN
 SELECT * INTO s FROM public.swap_sends WHERE id=_id FOR UPDATE;
 IF NOT FOUND OR s.status<>'signing' THEN RAISE EXCEPTION 'Cannot take over a swap signer'; END IF;
 IF s.signing_token IS NOT NULL AND (_owner IS NULL OR s.signing_token IS DISTINCT FROM _owner OR s.signing_until IS NULL OR s.signing_until<=clock_timestamp()) THEN RAISE EXCEPTION 'Cannot take over or revive a swap signer'; END IF;
 IF s.signing_token IS NULL AND _owner IS NOT NULL THEN RAISE EXCEPTION 'Swap has no owned signer'; END IF;
 IF s.signing_token IS NOT NULL THEN
  IF s.parent_working_until IS NOT NULL AND NOT public.tsd_route_payment_allowed(s.parent_id,s.user_id) THEN RAISE EXCEPTION 'TSD parent payment is no longer allowed'; END IF;
  UPDATE public.swap_sends SET signing_until=until_at WHERE id=s.id;
  RETURN jsonb_build_object('id',s.id,'created',false,'token',s.signing_token,'until',until_at);
 END IF;
 SELECT working_until INTO parent_until FROM public.tsd_routes WHERE id=s.parent_id AND user_id=s.user_id FOR SHARE;
 IF FOUND THEN
  IF parent_until IS NULL OR parent_until<=clock_timestamp() OR NOT public.tsd_route_payment_allowed(s.parent_id,s.user_id) THEN RAISE EXCEPTION 'TSD parent is not claimed for payment'; END IF;
  until_at:=least(until_at,parent_until);
 END IF;
 IF until_at<=clock_timestamp() THEN RAISE EXCEPTION 'Swap signing ownership ended'; END IF;
 token:=gen_random_uuid(); created:=true;
 UPDATE public.swap_sends SET signing_token=token,signing_until=until_at,parent_working_until=parent_until WHERE id=s.id;
 RETURN jsonb_build_object('id',s.id,'created',created,'token',token,'until',until_at);
END $$;

CREATE OR REPLACE FUNCTION public.record_swap_payment_core(_id uuid,_step text,_txid text,_raw text,_network text,_from text,_expires timestamptz,_nonce bigint DEFAULT NULL,_owner uuid DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s public.swap_sends; e public.swap_payment_evidence;
BEGIN
 SELECT * INTO s FROM public.swap_sends WHERE id=_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Swap not found'; END IF;
 SELECT * INTO e FROM public.swap_payment_evidence WHERE swap_id=_id AND step=_step;
 IF FOUND THEN RETURN e.txid=_txid AND e.raw=_raw AND e.network=_network AND e.source_address=_from AND e.nonce IS NOT DISTINCT FROM _nonce; END IF;
 IF s.status<>'signing' THEN RAISE EXCEPTION 'This swap is not signing'; END IF;
 IF s.signing_token IS NOT NULL AND (_owner IS DISTINCT FROM s.signing_token OR s.signing_until IS NULL OR s.signing_until<=clock_timestamp()) THEN RAISE EXCEPTION 'Swap signing ownership ended'; END IF;
 IF s.signing_token IS NULL AND _owner IS NOT NULL THEN RAISE EXCEPTION 'Swap has no owned signer'; END IF;
 IF _from IS DISTINCT FROM s.from_address OR _network IS DISTINCT FROM (CASE split_part(s.from_asset,'.',1) WHEN 'ETH' THEN 'ethereum' WHEN 'BSC' THEN 'bsc' WHEN 'BASE' THEN 'base' ELSE lower(split_part(s.from_asset,'.',1)) END) THEN RAISE EXCEPTION 'Payment source does not match the operation'; END IF;
 IF s.parent_working_until IS NOT NULL AND NOT public.tsd_route_payment_allowed(s.parent_id,s.user_id) THEN RAISE EXCEPTION 'TSD parent payment is no longer allowed'; END IF;
 IF EXISTS(SELECT 1 FROM public.tsd_routes r WHERE r.id=s.parent_id AND NOT public.tsd_route_payment_allowed(r.id,s.user_id)) THEN RAISE EXCEPTION 'TSD parent payment is no longer allowed'; END IF;
 IF _nonce IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtext('signed_nonce:'||_network||':'||lower(_from)||':'||_nonce::text)); END IF;
 IF _step NOT IN ('txid','approve_txid','reset_txid') OR _raw IS NULL OR length(_raw)<2 OR _expires<=clock_timestamp() THEN RAISE EXCEPTION 'Incomplete or expired signed payment'; END IF;
 IF s.parent_id IS NOT NULL AND NOT public.swap_send_parent_live(s.user_id,s.parent_id) THEN RAISE EXCEPTION 'This child has no live approved parent'; END IF;
 SELECT * INTO e FROM public.swap_payment_evidence WHERE swap_id=_id AND step=_step;
 IF FOUND THEN RETURN e.txid=_txid AND e.raw=_raw AND e.network=_network AND e.source_address=_from AND e.nonce IS NOT DISTINCT FROM _nonce; END IF;
 IF (_step='txid' AND s.txid IS NOT NULL) OR (_step='approve_txid' AND s.approve_txid IS NOT NULL) OR (_step='reset_txid' AND s.reset_txid IS NOT NULL) THEN RAISE EXCEPTION 'Historical hash-only payment cannot be re-signed'; END IF;
 IF _nonce IS NOT NULL AND (EXISTS(SELECT 1 FROM public.escrows WHERE sent_network=_network AND lower(sent_from)=lower(_from) AND sent_nonce=_nonce)
  OR (_network='ethereum' AND EXISTS(SELECT 1 FROM public.tsd_routes WHERE lower(evm_address)=lower(_from) AND usdc_nonce=_nonce))) THEN RAISE EXCEPTION 'Nonce already carries payment evidence'; END IF;
 INSERT INTO public.swap_payment_evidence(swap_id,step,user_id,network,source_address,txid,raw,nonce,quote_expires_at) VALUES(_id,_step,s.user_id,_network,_from,_txid,_raw,_nonce,_expires);
 UPDATE public.swap_sends SET txid=CASE WHEN _step='txid' THEN _txid ELSE txid END,approve_txid=CASE WHEN _step='approve_txid' THEN _txid ELSE approve_txid END,reset_txid=CASE WHEN _step='reset_txid' THEN _txid ELSE reset_txid END,updated_at=now() WHERE id=_id;
 RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.assign_swap_signer(uuid,uuid),public.record_swap_payment_core(uuid,text,text,text,text,text,timestamptz,bigint,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.assign_swap_signer(uuid,uuid) TO service_role;