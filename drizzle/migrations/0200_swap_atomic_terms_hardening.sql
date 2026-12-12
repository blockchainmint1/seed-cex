-- Null or incomplete JSON terms must fail closed, not become a null-valued operation.
CREATE OR REPLACE FUNCTION public.reserve_approved_swap(_approval uuid,_args jsonb,_meta jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE a public.send_approvals; s public.swap_sends; rid uuid; u uuid:=(_args->>'_user_id')::uuid;
BEGIN
 IF jsonb_typeof(_args) IS DISTINCT FROM 'object' OR jsonb_typeof(_meta) IS DISTINCT FROM 'object'
  OR NOT (_args ?& ARRAY['_user_id','_link_id','_protocol','_pocket','_from_asset','_to_asset','_amount_in','_amount_usd','_expected_out','_min_out','_from_address','_destination','_vault','_router','_memo','_per_swap_max_usd','_daily_max_usd'])
  OR NOT (_meta ?& ARRAY['from','to','protocol','shownOut'])
  OR EXISTS(SELECT 1 FROM jsonb_each(_args) kv WHERE kv.value='null'::jsonb AND kv.key<>'_route_id')
  OR EXISTS(SELECT 1 FROM jsonb_each(_meta) kv WHERE kv.value='null'::jsonb) THEN RAISE EXCEPTION 'Incomplete swap reservation terms'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('swap_send:'||u::text));
 SELECT * INTO a FROM public.send_approvals WHERE id=_approval FOR UPDATE;
 IF NOT FOUND OR NOT COALESCE(a.user_id=u AND a.link_id=(_args->>'_link_id')::uuid AND a.purpose='swap_out'
  AND a.amount=(_args->>'_amount_in')::numeric AND a.amount>0 AND a.from_address=_args->>'_from_address' AND a.to_address=_args->>'_destination'
  AND a.leg=_meta->>'from' AND a.meta @> _meta AND (a.needs_pin OR a.needs_tap)
  AND (NOT a.needs_pin OR a.pin_verified_at IS NOT NULL) AND (NOT a.needs_tap OR a.tap_verified_at IS NOT NULL),false) THEN RAISE EXCEPTION 'No matching owner approval'; END IF;
 SELECT * INTO s FROM public.swap_sends WHERE approval_id=_approval;
 IF FOUND THEN
  IF a.status<>'used' OR s.user_id<>u OR s.link_id<>a.link_id OR s.amount_in<>a.amount OR s.from_address<>a.from_address OR s.destination<>a.to_address
   OR s.from_asset<>_args->>'_from_asset' OR s.to_asset<>_args->>'_to_asset' THEN RAISE EXCEPTION 'Existing approval operation does not match'; END IF;
  RETURN jsonb_build_object('id',s.id,'created',false);
 END IF;
 IF a.status IS DISTINCT FROM 'approved' OR a.expires_at IS NULL OR a.expires_at<=now() OR a.error IS NOT NULL OR _args->>'_route_id' IS NOT NULL THEN RAISE EXCEPTION 'Approval cannot create another operation'; END IF;
 UPDATE public.send_approvals SET status='used',used_at=now() WHERE id=a.id;
 rid:=public.reserve_swap_send(u,(_args->>'_link_id')::uuid,_args->>'_protocol',_args->>'_pocket',_args->>'_from_asset',_args->>'_to_asset',
 (_args->>'_amount_in')::numeric,(_args->>'_amount_usd')::numeric,(_args->>'_expected_out')::numeric,(_args->>'_min_out')::numeric,
 _args->>'_from_address',_args->>'_destination',_args->>'_vault',_args->>'_router',_args->>'_memo',(_args->>'_per_swap_max_usd')::numeric,(_args->>'_daily_max_usd')::numeric,NULL);
 UPDATE public.swap_sends SET approval_id=a.id WHERE id=rid;
 RETURN jsonb_build_object('id',rid,'created',true);
END $$;
