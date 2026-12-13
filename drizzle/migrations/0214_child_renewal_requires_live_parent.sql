CREATE OR REPLACE FUNCTION public.assign_swap_signer(_id uuid,_owner uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s public.swap_sends; token uuid; until_at timestamptz:=clock_timestamp()+interval '2 minutes'; parent_until timestamptz; created boolean:=false;
BEGIN
 SELECT * INTO s FROM public.swap_sends WHERE id=_id FOR UPDATE;
 IF NOT FOUND OR s.status<>'signing' THEN RAISE EXCEPTION 'Cannot take over a swap signer'; END IF;
 IF s.signing_token IS NOT NULL AND (_owner IS NULL OR s.signing_token IS DISTINCT FROM _owner OR s.signing_until IS NULL OR s.signing_until<=clock_timestamp()) THEN RAISE EXCEPTION 'Cannot take over or revive a swap signer'; END IF;
 IF s.signing_token IS NULL AND _owner IS NOT NULL THEN RAISE EXCEPTION 'Swap has no owned signer'; END IF;
 IF s.signing_token IS NOT NULL THEN
  IF s.parent_working_until IS NOT NULL AND NOT public.tsd_route_payment_allowed(s.parent_id,s.user_id) THEN RAISE EXCEPTION 'TSD parent payment is no longer allowed'; END IF;
  IF s.parent_id IS NOT NULL AND NOT public.swap_send_parent_live(s.user_id,s.parent_id) THEN RAISE EXCEPTION 'This child has no live approved parent'; END IF;
  UPDATE public.swap_sends SET signing_until=until_at WHERE id=s.id;
  RETURN jsonb_build_object('id',s.id,'created',false,'token',s.signing_token,'until',until_at);
 END IF;
 SELECT working_until INTO parent_until FROM public.tsd_routes WHERE id=s.parent_id AND user_id=s.user_id FOR SHARE;
 IF FOUND THEN
  IF parent_until IS NULL OR parent_until<=clock_timestamp() OR NOT public.tsd_route_payment_allowed(s.parent_id,s.user_id) THEN RAISE EXCEPTION 'TSD parent is not claimed for payment'; END IF;
  until_at:=least(until_at,parent_until);
 END IF;
 IF until_at<=clock_timestamp() THEN RAISE EXCEPTION 'Swap signing ownership ended'; END IF;
 token:=gen_random_uuid(); created:=true;
 UPDATE public.swap_sends SET signing_token=token,signing_until=until_at,parent_working_until=parent_until WHERE id=s.id;
 RETURN jsonb_build_object('id',s.id,'created',created,'token',token,'until',until_at);
END $$;
REVOKE ALL ON FUNCTION public.assign_swap_signer(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.assign_swap_signer(uuid,uuid),public.record_swap_payment_core(uuid,text,text,text,text,text,timestamptz,bigint,uuid),public.record_swap_payment_owned(uuid,uuid,text,text,text,text,text,timestamptz,bigint),public.record_swap_payment(uuid,text,text,text,text,text,timestamptz,bigint) TO service_role;