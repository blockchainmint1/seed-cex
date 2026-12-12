-- Exact signed payment bytes, never recreated from a hash. Existing historical hashes are not backfilled.
ALTER TABLE public.tsd_routes ADD COLUMN tsd_raw text, ADD COLUMN usdc_raw text, ADD COLUMN usdc_nonce bigint, ADD COLUMN payment_rebroadcast_at timestamptz;
CREATE FUNCTION public.tsd_signed_evidence_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF TG_OP='INSERT' AND (NEW.tsd_raw IS NOT NULL OR NEW.usdc_raw IS NOT NULL OR NEW.usdc_nonce IS NOT NULL) THEN RAISE EXCEPTION 'New routes cannot carry signed evidence'; END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.tsd_raw IS NOT NULL AND NEW.tsd_raw IS DISTINCT FROM OLD.tsd_raw THEN RAISE EXCEPTION 'Signed TSD bytes cannot change'; END IF;
  IF OLD.usdc_raw IS NOT NULL AND (NEW.usdc_raw IS DISTINCT FROM OLD.usdc_raw OR NEW.usdc_nonce IS DISTINCT FROM OLD.usdc_nonce) THEN RAISE EXCEPTION 'Signed USDC bytes cannot change'; END IF;
  IF NEW.tsd_raw IS DISTINCT FROM OLD.tsd_raw AND (OLD.tsd_txid IS NOT NULL OR NEW.tsd_txid IS NULL OR NEW.tsd_raw IS NULL) THEN RAISE EXCEPTION 'TSD bytes and hash must be recorded together'; END IF;
  IF NEW.usdc_raw IS DISTINCT FROM OLD.usdc_raw AND (OLD.usdc_txid IS NOT NULL OR NEW.usdc_txid IS NULL OR NEW.usdc_raw IS NULL OR NEW.usdc_nonce IS NULL) THEN RAISE EXCEPTION 'USDC bytes, nonce and hash must be recorded together'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tsd_signed_evidence_guard BEFORE INSERT OR UPDATE ON public.tsd_routes FOR EACH ROW EXECUTE FUNCTION public.tsd_signed_evidence_guard();
REVOKE ALL ON FUNCTION public.tsd_signed_evidence_guard() FROM PUBLIC,anon,authenticated;
CREATE UNIQUE INDEX tsd_usdc_nonce_once ON public.tsd_routes(lower(evm_address),usdc_nonce) WHERE usdc_nonce IS NOT NULL;
CREATE FUNCTION public.record_tsd_signed_payment(_id uuid,_user uuid,_lease timestamptz,_step text,_txid text,_raw text,_nonce bigint DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.tsd_routes;
BEGIN
 SELECT * INTO r FROM public.tsd_routes WHERE id=_id AND user_id=_user FOR UPDATE;
 IF NOT FOUND OR r.working_until IS DISTINCT FROM _lease OR _lease<=clock_timestamp() THEN RAISE EXCEPTION 'TSD worker lease ended; nothing may be broadcast'; END IF;
 IF _step NOT IN ('tsd','usdc') OR _txid IS NULL OR _raw IS NULL OR length(_raw)<2 THEN RAISE EXCEPTION 'Incomplete signed evidence'; END IF;
 IF NOT public.tsd_route_payment_allowed(_id,_user) THEN RAISE EXCEPTION 'TSD payment has no live approval'; END IF;
 IF _step='tsd' THEN
  IF r.direction<>'buy' OR r.stage<>'sending_tsd' THEN RAISE EXCEPTION 'Wrong TSD payment step'; END IF;
  IF r.tsd_txid IS NOT NULL THEN RETURN r.tsd_txid=_txid AND r.tsd_raw=_raw; END IF;
  UPDATE public.tsd_routes SET tsd_txid=_txid,tsd_raw=_raw,updated_at=now() WHERE id=_id;
 ELSE
  IF r.direction<>'sell' OR r.stage<>'minting' OR _nonce IS NULL THEN RAISE EXCEPTION 'Wrong USDC payment step'; END IF;
  IF r.usdc_txid IS NOT NULL THEN RETURN r.usdc_txid=_txid AND r.usdc_raw=_raw AND r.usdc_nonce=_nonce; END IF;
  IF EXISTS(SELECT 1 FROM public.escrows WHERE sent_network='ethereum' AND lower(sent_from)=lower(r.evm_address) AND sent_nonce=_nonce) THEN RAISE EXCEPTION 'Nonce already carries payment evidence'; END IF;
  UPDATE public.tsd_routes SET usdc_txid=_txid,usdc_raw=_raw,usdc_nonce=_nonce,updated_at=now() WHERE id=_id;
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.record_tsd_signed_payment(uuid,uuid,timestamptz,text,text,text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_tsd_signed_payment(uuid,uuid,timestamptz,text,text,text,bigint) TO service_role;
COMMENT ON COLUMN public.tsd_routes.tsd_raw IS 'Private exact signed carrier bytes, committed with hash before broadcast; historical hash-only payments remain monitor-only.';
COMMENT ON COLUMN public.tsd_routes.usdc_raw IS 'Private exact signed Ethereum bytes, committed with hash and nonce before broadcast; never re-sign an uncertain payment.';
