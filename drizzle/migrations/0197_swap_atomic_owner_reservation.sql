-- Consent consumption and operation creation are one transaction. Used consent only adopts its existing operation.
CREATE UNIQUE INDEX swap_sends_approval_once ON public.swap_sends(approval_id) WHERE approval_id IS NOT NULL;
CREATE FUNCTION public.reserve_approved_swap(_approval uuid,_args jsonb,_meta jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE a public.send_approvals; s public.swap_sends; rid uuid; u uuid:=(_args->>'_user_id')::uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('swap_send:'||u::text));
 SELECT * INTO a FROM public.send_approvals WHERE id=_approval FOR UPDATE;
 IF NOT FOUND OR a.user_id<>u OR a.link_id<>(_args->>'_link_id')::uuid OR a.purpose<>'swap_out'
  OR a.amount<>(_args->>'_amount_in')::numeric OR a.from_address<>_args->>'_from_address' OR a.to_address<>_args->>'_destination'
  OR NOT a.meta @> _meta OR NOT(a.needs_pin OR a.needs_tap) OR (a.needs_pin AND a.pin_verified_at IS NULL) OR (a.needs_tap AND a.tap_verified_at IS NULL) THEN RAISE EXCEPTION 'No matching owner approval'; END IF;
 SELECT * INTO s FROM public.swap_sends WHERE approval_id=_approval;
 IF FOUND THEN
  IF a.status<>'used' OR s.user_id<>u OR s.link_id<>a.link_id OR s.amount_in<>a.amount OR s.from_address<>a.from_address OR s.destination<>a.to_address
   OR s.from_asset<>_args->>'_from_asset' OR s.to_asset<>_args->>'_to_asset' THEN RAISE EXCEPTION 'Existing approval operation does not match'; END IF;
  RETURN jsonb_build_object('id',s.id,'created',false);
 END IF;
 IF a.status<>'approved' OR a.expires_at<=now() OR a.error IS NOT NULL OR _args->>'_route_id' IS NOT NULL THEN RAISE EXCEPTION 'Approval cannot create another operation'; END IF;
 UPDATE public.send_approvals SET status='used',used_at=now() WHERE id=a.id;
 rid:=public.reserve_swap_send(u,(_args->>'_link_id')::uuid,_args->>'_protocol',_args->>'_pocket',_args->>'_from_asset',_args->>'_to_asset',
 (_args->>'_amount_in')::numeric,(_args->>'_amount_usd')::numeric,(_args->>'_expected_out')::numeric,(_args->>'_min_out')::numeric,
 _args->>'_from_address',_args->>'_destination',_args->>'_vault',_args->>'_router',_args->>'_memo',(_args->>'_per_swap_max_usd')::numeric,(_args->>'_daily_max_usd')::numeric,NULL);
 UPDATE public.swap_sends SET approval_id=a.id WHERE id=rid;
 RETURN jsonb_build_object('id',rid,'created',true);
END $$;
REVOKE ALL ON FUNCTION public.reserve_approved_swap(uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_approved_swap(uuid,jsonb,jsonb) TO service_role;
