ALTER TABLE public.swap_sends ADD COLUMN signing_token uuid, ADD COLUMN signing_until timestamptz, ADD COLUMN parent_working_until timestamptz;
CREATE FUNCTION public.swap_signing_owner_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
 IF OLD.signing_token IS NOT NULL AND (NEW.signing_token IS DISTINCT FROM OLD.signing_token OR NEW.signing_until IS DISTINCT FROM OLD.signing_until OR NEW.parent_working_until IS DISTINCT FROM OLD.parent_working_until) THEN RAISE EXCEPTION 'Signing ownership cannot be replaced'; END IF;
 IF OLD.signing_token IS NULL AND NEW.signing_token IS NOT NULL AND (OLD.status<>'signing' OR OLD.txid IS NOT NULL OR OLD.approve_txid IS NOT NULL OR OLD.reset_txid IS NOT NULL OR EXISTS(SELECT 1 FROM public.swap_payment_evidence e WHERE e.swap_id=OLD.id)) THEN RAISE EXCEPTION 'Cannot take over historical evidence'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER swap_signing_owner_guard BEFORE UPDATE ON public.swap_sends FOR EACH ROW EXECUTE FUNCTION public.swap_signing_owner_guard();
REVOKE ALL ON FUNCTION public.swap_signing_owner_guard() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.reserve_swap_send(_user_id uuid, _link_id uuid, _protocol text, _pocket text, _from_asset text, _to_asset text, _amount_in numeric, _amount_usd numeric, _expected_out numeric, _min_out numeric, _from_address text, _destination text, _vault text, _router text, _memo text, _per_swap_max_usd numeric, _daily_max_usd numeric, _route_id uuid DEFAULT NULL)
  RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _used numeric;
  _id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('swap_send:' || _user_id::text));

  UPDATE public.swap_sends
     SET status = CASE WHEN txid IS NULL AND approve_txid IS NULL AND reset_txid IS NULL AND NOT EXISTS(SELECT 1 FROM public.swap_payment_evidence e WHERE e.swap_id=swap_sends.id) THEN 'failed' ELSE 'unknown' END,
         error = COALESCE(error, 'Send did not finish; checked by hand'),
         updated_at = now()
   WHERE user_id = _user_id AND status = 'signing' AND ((signing_token IS NULL AND created_at < now() - interval '10 minutes') OR (signing_token IS NOT NULL AND signing_until<=clock_timestamp()));

  IF EXISTS (SELECT 1 FROM public.swap_sends WHERE user_id = _user_id AND pocket = _pocket AND status = 'signing') THEN
    RAISE EXCEPTION 'Another swap from this pocket is still being sent. Wait a minute and try again.';
  END IF;

  -- HC1: a leg that names a parent swap must name a real, approved, in-progress one owned by this member.
  IF _route_id IS NOT NULL AND NOT public.swap_send_parent_live(_user_id, _route_id) THEN
    RAISE EXCEPTION 'This swap step has no approved parent swap. Nothing was sent.';
  END IF;

  IF _amount_usd > _per_swap_max_usd THEN
    RAISE EXCEPTION 'This swap is over the $% per-swap limit.', _per_swap_max_usd;
  END IF;

  SELECT COALESCE(SUM(amount_usd), 0) INTO _used FROM (
    SELECT amount_usd FROM public.swap_sends
     WHERE user_id = _user_id AND status <> 'failed' AND created_at > now() - interval '24 hours'
    UNION ALL
    SELECT amount_usd FROM public.tsd_routes
     WHERE user_id = _user_id AND stage <> 'failed' AND swap_send_id IS NULL
       AND (_route_id IS NULL OR id <> _route_id)
       AND created_at > now() - interval '24 hours'
  ) u;
  IF _used + _amount_usd > _daily_max_usd THEN
    RAISE EXCEPTION 'This swap would pass the $% daily limit ($% used in the last 24 hours).', _daily_max_usd, round(_used, 2);
  END IF;

  INSERT INTO public.swap_sends (user_id, link_id, protocol, pocket, from_asset, to_asset, amount_in, amount_usd,
    expected_out, min_out, from_address, destination, vault, router, memo, parent_id)
  VALUES (_user_id, _link_id, _protocol, _pocket, _from_asset, _to_asset, _amount_in, _amount_usd,
    _expected_out, _min_out, _from_address, _destination, _vault, _router, _memo, _route_id)
  RETURNING id INTO _id;
  RETURN _id;
END;
$function$;
REVOKE ALL ON FUNCTION public.reserve_swap_send(uuid, uuid, text, text, text, text, numeric, numeric, numeric, numeric, text, text, text, text, text, numeric, numeric, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_swap_send(uuid, uuid, text, text, text, text, numeric, numeric, numeric, numeric, text, text, text, text, text, numeric, numeric, uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.record_swap_payment_core(_id uuid,_step text,_txid text,_raw text,_network text,_from text,_expires timestamptz,_nonce bigint DEFAULT NULL,_owner uuid DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s public.swap_sends; e public.swap_payment_evidence;
BEGIN
 SELECT * INTO s FROM public.swap_sends WHERE id=_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Swap not found'; END IF;
 SELECT * INTO e FROM public.swap_payment_evidence WHERE swap_id=_id AND step=_step;
 IF FOUND THEN RETURN e.txid=_txid AND e.raw=_raw AND e.network=_network AND e.source_address=_from AND e.nonce IS NOT DISTINCT FROM _nonce; END IF;
 IF s.status<>'signing' THEN RAISE EXCEPTION 'This swap is not signing'; END IF;
 IF s.signing_token IS NOT NULL AND (_owner IS DISTINCT FROM s.signing_token OR s.signing_until IS NULL OR s.signing_until<=clock_timestamp()) THEN RAISE EXCEPTION 'Swap signing ownership ended'; END IF;
 IF s.signing_token IS NULL AND _owner IS NOT NULL THEN RAISE EXCEPTION 'Swap has no owned signer'; END IF;
 IF _from IS DISTINCT FROM s.from_address OR _network IS DISTINCT FROM (CASE split_part(s.from_asset,'.',1) WHEN 'ETH' THEN 'ethereum' WHEN 'BSC' THEN 'bsc' WHEN 'BASE' THEN 'base' ELSE lower(split_part(s.from_asset,'.',1)) END) THEN RAISE EXCEPTION 'Payment source does not match the operation'; END IF;
 IF s.parent_working_until IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.tsd_routes r WHERE r.id=s.parent_id AND r.user_id=s.user_id AND r.working_until=s.parent_working_until AND r.working_until>clock_timestamp() AND public.tsd_route_payment_allowed(r.id,r.user_id)) THEN RAISE EXCEPTION 'TSD parent lease or live consent ended'; END IF;
 IF EXISTS(SELECT 1 FROM public.tsd_routes r WHERE r.id=s.parent_id AND NOT public.tsd_route_payment_allowed(r.id,s.user_id)) THEN RAISE EXCEPTION 'TSD parent payment is no longer allowed'; END IF;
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

CREATE OR REPLACE FUNCTION public.record_swap_payment(_id uuid,_step text,_txid text,_raw text,_network text,_from text,_expires timestamptz,_nonce bigint DEFAULT NULL) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
 SELECT public.record_swap_payment_core(_id,_step,_txid,_raw,_network,_from,_expires,_nonce,NULL); $$;
CREATE FUNCTION public.record_swap_payment_owned(_id uuid,_owner uuid,_step text,_txid text,_raw text,_network text,_from text,_expires timestamptz,_nonce bigint DEFAULT NULL) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
 SELECT public.record_swap_payment_core(_id,_step,_txid,_raw,_network,_from,_expires,_nonce,_owner); $$;
CREATE FUNCTION public.assign_swap_signer(_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s public.swap_sends; token uuid:=gen_random_uuid(); until_at timestamptz:=clock_timestamp()+interval '2 minutes'; parent_until timestamptz;
BEGIN
 SELECT * INTO s FROM public.swap_sends WHERE id=_id FOR UPDATE;
 IF NOT FOUND OR s.status<>'signing' OR s.signing_token IS NOT NULL THEN RAISE EXCEPTION 'Cannot take over a swap signer'; END IF;
 SELECT working_until INTO parent_until FROM public.tsd_routes WHERE id=s.parent_id AND user_id=s.user_id FOR SHARE;
 IF FOUND THEN
  IF parent_until IS NULL OR parent_until<=clock_timestamp() OR NOT public.tsd_route_payment_allowed(s.parent_id,s.user_id) THEN RAISE EXCEPTION 'TSD parent is not claimed for payment'; END IF;
  until_at:=least(until_at,parent_until);
 END IF;
 UPDATE public.swap_sends SET signing_token=token,signing_until=until_at,parent_working_until=parent_until WHERE id=s.id;
 RETURN jsonb_build_object('id',s.id,'created',true,'token',token,'until',until_at);
END $$;
CREATE FUNCTION public.reserve_approved_swap_owned(_approval uuid,_args jsonb,_meta jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE reserved jsonb;
BEGIN
 reserved:=public.reserve_approved_swap(_approval,_args,_meta);
 IF (reserved->>'created')::boolean THEN RETURN public.assign_swap_signer((reserved->>'id')::uuid); END IF;
 RETURN reserved;
END $$;
CREATE FUNCTION public.reserve_swap_send_owned(_args jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE rid uuid;
BEGIN
 rid:=public.reserve_swap_send((_args->>'_user_id')::uuid,(_args->>'_link_id')::uuid,_args->>'_protocol',_args->>'_pocket',_args->>'_from_asset',_args->>'_to_asset',
 (_args->>'_amount_in')::numeric,(_args->>'_amount_usd')::numeric,(_args->>'_expected_out')::numeric,(_args->>'_min_out')::numeric,
 _args->>'_from_address',_args->>'_destination',_args->>'_vault',_args->>'_router',_args->>'_memo',(_args->>'_per_swap_max_usd')::numeric,(_args->>'_daily_max_usd')::numeric,(_args->>'_route_id')::uuid);
 RETURN public.assign_swap_signer(rid);
END $$;
REVOKE ALL ON FUNCTION public.record_swap_payment_core(uuid,text,text,text,text,text,timestamptz,bigint,uuid),public.record_swap_payment_owned(uuid,uuid,text,text,text,text,text,timestamptz,bigint),public.assign_swap_signer(uuid),public.reserve_approved_swap_owned(uuid,jsonb,jsonb),public.reserve_swap_send_owned(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_swap_payment_owned(uuid,uuid,text,text,text,text,text,timestamptz,bigint),public.reserve_approved_swap_owned(uuid,jsonb,jsonb),public.reserve_swap_send_owned(jsonb) TO service_role;
