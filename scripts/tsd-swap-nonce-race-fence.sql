-- Serialize durable TSD and swap nonce recording across their different evidence stores.
CREATE OR REPLACE FUNCTION public.record_tsd_signed_payment(_id uuid,_user uuid,_lease timestamptz,_step text,_txid text,_raw text,_nonce bigint DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.tsd_routes;
BEGIN
 SELECT * INTO r FROM public.tsd_routes WHERE id=_id AND user_id=_user FOR UPDATE;
 IF NOT FOUND OR r.working_until IS DISTINCT FROM _lease OR _lease<=clock_timestamp() THEN RAISE EXCEPTION 'TSD worker lease ended; nothing may be broadcast'; END IF;
 IF _step='usdc' AND _nonce IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtext('signed_nonce:ethereum:'||lower(r.evm_address)||':'||_nonce::text)); END IF;
 IF _step NOT IN ('tsd','usdc') OR _txid IS NULL OR _raw IS NULL OR length(_raw)<2 THEN RAISE EXCEPTION 'Incomplete signed evidence'; END IF;
 IF NOT public.tsd_route_payment_allowed(_id,_user) THEN RAISE EXCEPTION 'TSD payment has no live approval'; END IF;
 IF _step='tsd' THEN
  IF r.direction<>'buy' OR r.stage<>'sending_tsd' THEN RAISE EXCEPTION 'Wrong TSD payment step'; END IF;
  IF r.tsd_txid IS NOT NULL THEN RETURN r.tsd_txid=_txid AND r.tsd_raw=_raw; END IF;
  UPDATE public.tsd_routes SET tsd_txid=_txid,tsd_raw=_raw,updated_at=now() WHERE id=_id;
 ELSE
  IF r.direction<>'sell' OR r.stage<>'minting' OR _nonce IS NULL THEN RAISE EXCEPTION 'Wrong USDC payment step'; END IF;
  IF r.usdc_txid IS NOT NULL THEN RETURN r.usdc_txid=_txid AND r.usdc_raw=_raw AND r.usdc_nonce=_nonce; END IF;
  IF EXISTS(SELECT 1 FROM public.swap_payment_evidence WHERE network='ethereum' AND lower(source_address)=lower(r.evm_address) AND nonce=_nonce) THEN RAISE EXCEPTION 'Nonce already carries swap payment evidence'; END IF;
  IF EXISTS(SELECT 1 FROM public.escrows WHERE sent_network='ethereum' AND lower(sent_from)=lower(r.evm_address) AND sent_nonce=_nonce) THEN RAISE EXCEPTION 'Nonce already carries payment evidence'; END IF;
  UPDATE public.tsd_routes SET usdc_txid=_txid,usdc_raw=_raw,usdc_nonce=_nonce,updated_at=now() WHERE id=_id;
 END IF;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.record_swap_payment(_id uuid,_step text,_txid text,_raw text,_network text,_from text,_expires timestamptz,_nonce bigint DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s public.swap_sends; e public.swap_payment_evidence;
BEGIN
 SELECT * INTO s FROM public.swap_sends WHERE id=_id FOR UPDATE;
 IF NOT FOUND OR s.status<>'signing' THEN RAISE EXCEPTION 'This swap is not signing'; END IF;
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