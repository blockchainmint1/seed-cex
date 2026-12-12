-- Revision consent is permanently for the swap leg; gas resume state is operational and mutable.
CREATE OR REPLACE FUNCTION public.tsd_revision_terms(r public.tsd_routes) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=public AS $$
 SELECT jsonb_build_object(
  'route_kind','tsd_route_revision','route_id',r.id,'revision',1,
  'fresh_out',r.approved_fresh_out,'revision_target','swapping',
  'original',public.tsd_approval_terms(r))
$$;
CREATE OR REPLACE FUNCTION public.tsd_revision_matches(r public.tsd_routes,a public.send_approvals) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public AS $$
 SELECT COALESCE(r.approved_fresh_out IS NOT NULL AND r.approval_origin<>'legacy'
  AND a.id=r.revision_approval_id AND a.user_id=r.user_id AND a.link_id=r.link_id
  AND a.purpose='swap_out' AND a.ref_id=r.id AND a.leg='tsd_route:revision'
  AND a.asset=CASE WHEN r.direction='buy' THEN 'USDC' ELSE r.coin END
  AND a.amount=CASE WHEN r.direction='buy' THEN r.usdc_amount ELSE r.amount_in END
  AND a.from_address=CASE WHEN r.direction='buy' THEN r.evm_address ELSE r.coin_address END
  AND a.to_address=CASE WHEN r.direction='buy' THEN r.coin_address ELSE r.evm_address END
  AND a.meta @> public.tsd_revision_terms(r)
  AND (a.needs_pin OR a.needs_tap) AND (NOT a.needs_pin OR a.pin_verified_at IS NOT NULL)
  AND (NOT a.needs_tap OR a.tap_verified_at IS NOT NULL) AND a.error IS NULL,false)
$$;
ALTER TABLE public.tsd_routes ADD COLUMN gas_confirmed_at timestamptz;
CREATE FUNCTION public.tsd_gas_confirmation_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF OLD.gas_confirmed_at IS NOT NULL AND NEW.gas_confirmed_at IS DISTINCT FROM OLD.gas_confirmed_at THEN
  RAISE EXCEPTION 'Confirmed gas evidence cannot change';
 END IF;
 IF NEW.gas_confirmed_at IS NOT NULL AND OLD.gas_txid IS NULL AND NEW.gas_txid IS NULL THEN
  RAISE EXCEPTION 'Gas confirmation needs a recorded transaction';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tsd_gas_confirmation_guard BEFORE UPDATE ON public.tsd_routes FOR EACH ROW EXECUTE FUNCTION public.tsd_gas_confirmation_guard();
REVOKE ALL ON FUNCTION public.tsd_gas_confirmation_guard() FROM PUBLIC,anon,authenticated;
COMMENT ON COLUMN public.tsd_routes.gas_confirmed_at IS 'Observed confirmation of the recorded Seeds gas top-up; retained when live AI execution is off so monitoring is not lost.';
