CREATE FUNCTION public.acquire_evm_bridge_capacity(_id uuid,_claim uuid,_holds jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.evm_bridge_transfers;
BEGIN
 SELECT * INTO r FROM public.evm_bridge_transfers WHERE id=_id FOR UPDATE;
 IF NOT FOUND OR r.claim_token IS NULL OR _claim IS DISTINCT FROM r.claim_token OR r.working_until IS NULL OR r.working_until<=clock_timestamp()
  OR r.status NOT IN ('initializing','approved','ready','origin_sent','attesting','destination_ready','destination_sent','tracking') THEN
  RAISE EXCEPTION 'Bridge worker ownership ended; no capacity was reserved';
 END IF;
 PERFORM public.acquire_asset_capacity(r.user_id,'evm_bridge',r.id,_holds);
END $$;
REVOKE ALL ON FUNCTION public.acquire_evm_bridge_capacity(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_evm_bridge_capacity(uuid,uuid,jsonb) TO service_role;

DROP FUNCTION public.record_evm_bridge_payment(uuid,uuid,text,text,text,text,text,text,text,text,bigint,text,text);
CREATE FUNCTION public.record_evm_bridge_payment(_id uuid,_claim uuid,_kind text,_network text,_target text,_data text,_value text,_gas text,_max_fee text,_max_priority text,_nonce bigint,_txid text,_raw text,_signer_key text,_signer_token uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.evm_bridge_transfers; e public.evm_bridge_payment_evidence;
BEGIN
 SELECT * INTO r FROM public.evm_bridge_transfers WHERE id=_id FOR UPDATE;
 IF NOT FOUND OR r.claim_token IS NULL OR _claim IS DISTINCT FROM r.claim_token OR r.working_until IS NULL OR r.working_until<=clock_timestamp() THEN RAISE EXCEPTION 'Bridge worker ownership ended'; END IF;
 IF NOT public.assert_evm_sign_lock(_signer_key,_signer_token) THEN RAISE EXCEPTION 'Bridge signer ownership ended'; END IF;
 IF (_kind IN ('reset','approve','origin') AND r.status<>'ready') OR (_kind='destination' AND r.status<>'destination_ready') THEN RAISE EXCEPTION 'Bridge is not at this signing stage'; END IF;
 IF _network NOT IN ('ethereum','base') OR _nonce<0 OR length(_raw)<3 OR _txid!~'^0x[0-9a-fA-F]{64}$' THEN RAISE EXCEPTION 'Incomplete signed bridge evidence'; END IF;
 IF (_kind IN ('reset','approve','origin') AND _network<>r.origin_network) OR (_kind='destination' AND _network<>r.destination_network) THEN RAISE EXCEPTION 'Bridge payment is on the wrong network'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.send_approvals a WHERE a.ref_id=r.id AND a.user_id=r.user_id AND a.link_id=r.link_id AND a.purpose='evm_bridge' AND a.status='used' AND a.meta->>'termsHash'=r.terms_hash) THEN RAISE EXCEPTION 'Bridge has no matching spent owner approval'; END IF;
 SELECT * INTO e FROM public.evm_bridge_payment_evidence WHERE transfer_id=_id AND kind=_kind;
 IF FOUND THEN RETURN e.txid=_txid AND e.raw=_raw AND e.nonce=_nonce AND e.network=_network; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('signed_nonce:'||_network||':'||lower(r.from_address)||':'||_nonce::text));
 IF EXISTS(SELECT 1 FROM public.escrows WHERE sent_network=_network AND lower(sent_from)=lower(r.from_address) AND sent_nonce=_nonce)
  OR EXISTS(SELECT 1 FROM public.swap_payment_evidence WHERE network=_network AND lower(source_address)=lower(r.from_address) AND nonce=_nonce)
  OR (_network='ethereum' AND EXISTS(SELECT 1 FROM public.tsd_routes WHERE lower(evm_address)=lower(r.from_address) AND usdc_nonce=_nonce))
  OR EXISTS(SELECT 1 FROM public.evm_bridge_payment_evidence WHERE network=_network AND lower(source_address)=lower(r.from_address) AND nonce=_nonce) THEN RAISE EXCEPTION 'Nonce already carries payment evidence'; END IF;
 INSERT INTO public.evm_bridge_payment_evidence(transfer_id,kind,network,source_address,target_address,data,value_wei,gas_limit,max_fee_wei,max_priority_fee_wei,nonce,txid,raw)
 VALUES(_id,_kind,_network,r.from_address,_target,_data,_value,_gas,_max_fee,_max_priority,_nonce,_txid,_raw);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.record_evm_bridge_payment(uuid,uuid,text,text,text,text,text,text,text,text,bigint,text,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_evm_bridge_payment(uuid,uuid,text,text,text,text,text,text,text,text,bigint,text,text,text,uuid) TO service_role;
