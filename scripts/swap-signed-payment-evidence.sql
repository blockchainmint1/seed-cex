ALTER TABLE public.swap_sends ADD COLUMN reset_txid text;
CREATE TABLE public.swap_payment_evidence (
 swap_id uuid NOT NULL REFERENCES public.swap_sends(id), step text NOT NULL CHECK(step IN ('txid','approve_txid','reset_txid')),
 user_id uuid NOT NULL, network text NOT NULL, source_address text NOT NULL, txid text NOT NULL, raw text NOT NULL,
 nonce bigint, quote_expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), rebroadcast_at timestamptz,
 PRIMARY KEY(swap_id,step), CHECK(length(raw)>1)
);
GRANT ALL ON public.swap_payment_evidence TO service_role;
ALTER TABLE public.swap_payment_evidence ENABLE ROW LEVEL SECURITY;
CREATE INDEX swap_payment_evidence_user_idx ON public.swap_payment_evidence(user_id);
CREATE UNIQUE INDEX swap_payment_nonce_once ON public.swap_payment_evidence(network,lower(source_address),nonce) WHERE nonce IS NOT NULL;
CREATE FUNCTION public.swap_payment_evidence_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Signed payment evidence cannot be deleted'; END IF;
 IF (to_jsonb(NEW)-'rebroadcast_at') IS DISTINCT FROM (to_jsonb(OLD)-'rebroadcast_at') THEN RAISE EXCEPTION 'Signed payment evidence cannot change'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER swap_payment_evidence_guard BEFORE UPDATE OR DELETE ON public.swap_payment_evidence FOR EACH ROW EXECUTE FUNCTION public.swap_payment_evidence_guard();
REVOKE ALL ON FUNCTION public.swap_payment_evidence_guard() FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.record_swap_payment(_id uuid,_step text,_txid text,_raw text,_network text,_from text,_expires timestamptz,_nonce bigint DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s public.swap_sends; e public.swap_payment_evidence;
BEGIN
 SELECT * INTO s FROM public.swap_sends WHERE id=_id FOR UPDATE;
 IF NOT FOUND OR s.status<>'signing' THEN RAISE EXCEPTION 'This swap is not signing'; END IF;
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
REVOKE ALL ON FUNCTION public.record_swap_payment(uuid,text,text,text,text,text,timestamptz,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_swap_payment(uuid,text,text,text,text,text,timestamptz,bigint) TO service_role;
