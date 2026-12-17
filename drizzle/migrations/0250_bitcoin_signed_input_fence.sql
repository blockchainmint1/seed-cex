CREATE TABLE public.btc_signed_transactions(txid text PRIMARY KEY,raw text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),CHECK(txid ~ '^[a-f0-9]{64}$'));
CREATE TABLE public.btc_signed_inputs(prev_txid text NOT NULL,vout integer NOT NULL CHECK(vout>=0),txid text NOT NULL REFERENCES public.btc_signed_transactions(txid),PRIMARY KEY(prev_txid,vout));
CREATE INDEX btc_signed_inputs_payment ON public.btc_signed_inputs(txid);
GRANT SELECT,INSERT ON public.btc_signed_transactions,public.btc_signed_inputs TO service_role;
ALTER TABLE public.btc_signed_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.btc_signed_inputs ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION public.guard_btc_signed_proof() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ BEGIN RAISE EXCEPTION 'Bitcoin signed evidence is append-only'; END $$;
CREATE TRIGGER guard_btc_signed_proof BEFORE UPDATE OR DELETE ON public.btc_signed_transactions FOR EACH ROW EXECUTE FUNCTION public.guard_btc_signed_proof();
CREATE TRIGGER guard_btc_signed_inputs BEFORE UPDATE OR DELETE ON public.btc_signed_inputs FOR EACH ROW EXECUTE FUNCTION public.guard_btc_signed_proof();
CREATE TRIGGER guard_btc_signed_proof_truncate BEFORE TRUNCATE ON public.btc_signed_transactions FOR EACH STATEMENT EXECUTE FUNCTION public.guard_btc_signed_proof();
CREATE TRIGGER guard_btc_signed_inputs_truncate BEFORE TRUNCATE ON public.btc_signed_inputs FOR EACH STATEMENT EXECUTE FUNCTION public.guard_btc_signed_proof();
CREATE FUNCTION public.record_btc_signed_inputs(_txid text,_raw text,_inputs jsonb) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE old_raw text;i record;claimed text;
BEGIN
 IF _txid !~ '^[a-f0-9]{64}$' OR _raw !~ '^[a-f0-9]+$' OR length(_raw)>800000 OR jsonb_typeof(_inputs)<>'array' OR jsonb_array_length(_inputs)<1 OR jsonb_array_length(_inputs)>5000 THEN RAISE EXCEPTION 'Invalid Bitcoin payment evidence'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('btc-payment:'||_txid,0));
 SELECT raw INTO old_raw FROM public.btc_signed_transactions WHERE txid=_txid;
 IF old_raw IS NOT NULL AND old_raw<>_raw THEN RAISE EXCEPTION 'Bitcoin payment evidence does not match'; END IF;
 INSERT INTO public.btc_signed_transactions(txid,raw) VALUES(_txid,_raw) ON CONFLICT DO NOTHING;
 FOR i IN SELECT x->>'txid' AS prev,(x->>'vout')::integer AS vout FROM jsonb_array_elements(_inputs)x ORDER BY x->>'txid',(x->>'vout')::integer LOOP
  IF i.prev !~ '^[a-f0-9]{64}$' OR i.vout<0 THEN RAISE EXCEPTION 'Invalid Bitcoin input'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('btc-input:'||i.prev||':'||i.vout,0));
  SELECT txid INTO claimed FROM public.btc_signed_inputs WHERE prev_txid=i.prev AND vout=i.vout;
  IF claimed IS NOT NULL AND claimed<>_txid THEN RAISE EXCEPTION 'Bitcoin input already reserved by another Seeds payment. No new payment was submitted.'; END IF;
  INSERT INTO public.btc_signed_inputs(prev_txid,vout,txid) VALUES(i.prev,i.vout,_txid) ON CONFLICT DO NOTHING;
 END LOOP;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.record_btc_signed_inputs(text,text,jsonb),public.guard_btc_signed_proof() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_btc_signed_inputs(text,text,jsonb) TO service_role;
ALTER TABLE public.order_requests ADD COLUMN settlement_model text NOT NULL DEFAULT 'legacy' CHECK(settlement_model IN ('legacy','native_btc'));
CREATE FUNCTION public.guard_request_settlement_model() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN IF NEW.settlement_model<>OLD.settlement_model OR NEW.pair<>OLD.pair THEN RAISE EXCEPTION 'Order request settlement identity is immutable'; END IF; RETURN NEW; END $$;
CREATE TRIGGER guard_request_settlement_model BEFORE UPDATE ON public.order_requests FOR EACH ROW EXECUTE FUNCTION public.guard_request_settlement_model();
REVOKE ALL ON FUNCTION public.guard_request_settlement_model() FROM PUBLIC,anon,authenticated;