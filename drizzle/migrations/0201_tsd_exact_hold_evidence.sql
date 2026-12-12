ALTER TABLE public.tsd_routes ADD COLUMN input_final_at timestamptz, ADD COLUMN usdc_final_at timestamptz, ADD COLUMN child_final_at timestamptz, ADD COLUMN fee_eth_hold numeric NOT NULL DEFAULT 0, ADD COLUMN fee_txc_hold numeric NOT NULL DEFAULT 0;
CREATE FUNCTION public.tsd_hold_evidence_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
 IF TG_OP='UPDATE' THEN
  IF OLD.input_final_at IS NOT NULL AND NEW.input_final_at IS DISTINCT FROM OLD.input_final_at THEN RAISE EXCEPTION 'Input finality evidence cannot change'; END IF;
  IF OLD.usdc_final_at IS NOT NULL AND NEW.usdc_final_at IS DISTINCT FROM OLD.usdc_final_at THEN RAISE EXCEPTION 'USDC finality evidence cannot change'; END IF;
  IF OLD.child_final_at IS NOT NULL AND NEW.child_final_at IS DISTINCT FROM OLD.child_final_at THEN RAISE EXCEPTION 'Child finality evidence cannot change'; END IF;
  IF (NEW.fee_eth_hold IS DISTINCT FROM OLD.fee_eth_hold OR NEW.fee_txc_hold IS DISTINCT FROM OLD.fee_txc_hold) AND (OLD.stage<>'reserved' OR OLD.authorized_at IS NOT NULL OR OLD.approval_id IS NOT NULL OR OLD.tsd_txid IS NOT NULL OR OLD.usdc_txid IS NOT NULL OR OLD.swap_send_id IS NOT NULL) THEN RAISE EXCEPTION 'Fee hold must be fixed before approval'; END IF;
 END IF;
 IF NEW.fee_eth_hold<0 OR NEW.fee_txc_hold<0 THEN RAISE EXCEPTION 'Negative fee hold'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tsd_hold_evidence_guard BEFORE UPDATE ON public.tsd_routes FOR EACH ROW EXECUTE FUNCTION public.tsd_hold_evidence_guard();
REVOKE ALL ON FUNCTION public.tsd_hold_evidence_guard() FROM PUBLIC,anon,authenticated;
COMMENT ON COLUMN public.tsd_routes.input_final_at IS 'Authoritative input-payment outcome, never inferred from absent lookups or a terminal label.';
COMMENT ON COLUMN public.tsd_routes.fee_eth_hold IS 'Only this route expected Ethereum gas budget, fixed before approval; zero when covered by Seeds.';