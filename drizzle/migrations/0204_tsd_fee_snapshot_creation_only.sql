ALTER TABLE public.tsd_routes ADD COLUMN fee_hold_initialized_at timestamptz;
CREATE OR REPLACE FUNCTION public.tsd_hold_evidence_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
 IF TG_OP='UPDATE' THEN
  IF OLD.input_final_at IS NOT NULL AND NEW.input_final_at IS DISTINCT FROM OLD.input_final_at THEN RAISE EXCEPTION 'Input finality evidence cannot change'; END IF;
  IF OLD.usdc_final_at IS NOT NULL AND NEW.usdc_final_at IS DISTINCT FROM OLD.usdc_final_at THEN RAISE EXCEPTION 'USDC finality evidence cannot change'; END IF;
  IF OLD.child_final_at IS NOT NULL AND NEW.child_final_at IS DISTINCT FROM OLD.child_final_at THEN RAISE EXCEPTION 'Child finality evidence cannot change'; END IF;
  IF OLD.fee_hold_initialized_at IS NOT NULL AND (NEW.fee_hold_initialized_at IS DISTINCT FROM OLD.fee_hold_initialized_at OR NEW.fee_eth_hold IS DISTINCT FROM OLD.fee_eth_hold OR NEW.fee_txc_hold IS DISTINCT FROM OLD.fee_txc_hold) THEN RAISE EXCEPTION 'Fee hold is already fixed'; END IF;
  IF NEW.fee_hold_initialized_at IS NOT NULL AND OLD.fee_hold_initialized_at IS NULL AND NOT(OLD.created_at=transaction_timestamp() AND OLD.stage='reserved' AND OLD.authorized_at IS NULL AND OLD.tsd_txid IS NULL AND OLD.usdc_txid IS NULL AND OLD.swap_send_id IS NULL AND OLD.working_until IS NULL) THEN RAISE EXCEPTION 'Fee hold must initialize with fresh creation'; END IF;
  IF (NEW.fee_eth_hold IS DISTINCT FROM OLD.fee_eth_hold OR NEW.fee_txc_hold IS DISTINCT FROM OLD.fee_txc_hold) AND NEW.fee_hold_initialized_at IS NULL THEN RAISE EXCEPTION 'Fee hold needs a creation snapshot'; END IF;
 END IF;
 IF NEW.fee_eth_hold<0 OR NEW.fee_txc_hold<0 THEN RAISE EXCEPTION 'Negative fee hold'; END IF;
 RETURN NEW;
END $$;
-- The route and its own fee snapshot are committed before any owner request.
CREATE OR REPLACE FUNCTION public.reserve_tsd_with_holds(_args jsonb,_fee_eth numeric,_fee_txc numeric,_ai_move uuid DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE rid uuid;
BEGIN
 IF _fee_eth IS NULL OR _fee_txc IS NULL OR _fee_eth<0 OR _fee_txc<0 THEN RAISE EXCEPTION 'Invalid route fee budget'; END IF;
 IF _ai_move IS NOT NULL THEN rid:=public.reserve_ai_tsd_route(_ai_move,_args);
 ELSE rid:=public.reserve_tsd_route((_args->>'_user_id')::uuid,(_args->>'_link_id')::uuid,_args->>'_direction',_args->>'_coin',_args->>'_coin_asset',
  (_args->>'_amount_in')::numeric,(_args->>'_amount_usd')::numeric,(_args->>'_shown_usdc')::numeric,(_args->>'_shown_out')::numeric,(_args->>'_bridge_fee_bps')::integer,
  _args->>'_txc_address',_args->>'_evm_address',_args->>'_coin_address',(_args->>'_per_swap_max_usd')::numeric,(_args->>'_daily_max_usd')::numeric,_args->>'_protocol',(_args->>'_parent_id')::uuid);
 END IF;
 UPDATE public.tsd_routes SET fee_eth_hold=_fee_eth,fee_txc_hold=_fee_txc,fee_hold_initialized_at=transaction_timestamp() WHERE id=rid AND fee_hold_initialized_at IS NULL AND created_at=transaction_timestamp() AND stage='reserved' AND authorized_at IS NULL;
 IF NOT EXISTS(SELECT 1 FROM public.tsd_routes WHERE id=rid AND fee_hold_initialized_at IS NOT NULL) THEN RAISE EXCEPTION 'Historical fee snapshot missing; monitoring only'; END IF;
 RETURN rid;
END $$;
REVOKE ALL ON FUNCTION public.reserve_tsd_with_holds(jsonb,numeric,numeric,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_tsd_with_holds(jsonb,numeric,numeric,uuid) TO service_role;
