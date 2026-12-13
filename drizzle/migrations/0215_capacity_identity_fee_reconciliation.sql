CREATE FUNCTION public.capacity_address(_address text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN btrim(_address)~'^0x[0-9A-Fa-f]+$' THEN lower(btrim(_address)) ELSE btrim(_address) END $$;

CREATE OR REPLACE FUNCTION public.begin_asset_capacity(_user_id uuid,_asset text,_source_address text,_token uuid,_ttl_seconds integer DEFAULT 30)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 _source_address:=public.capacity_address(_source_address);
 IF _user_id IS NULL OR _token IS NULL OR _asset IS NULL OR length(_asset)>180 OR _source_address IS NULL OR length(_source_address)>220
  OR _ttl_seconds IS NULL OR _ttl_seconds<1 OR _ttl_seconds>60 THEN RAISE EXCEPTION 'Invalid capacity observation'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('capacity:'||_user_id::text||':'||upper(_asset)||':'||_source_address));
 INSERT INTO public.asset_capacity_sessions(user_id,asset,source_address,token,expires_at) VALUES(_user_id,upper(_asset),_source_address,_token,clock_timestamp()+make_interval(secs=>_ttl_seconds))
 ON CONFLICT(user_id,asset,source_address) DO UPDATE SET token=EXCLUDED.token,expires_at=EXCLUDED.expires_at WHERE public.asset_capacity_sessions.expires_at<=clock_timestamp();
 RETURN EXISTS(SELECT 1 FROM public.asset_capacity_sessions s WHERE s.user_id=_user_id AND s.asset=upper(_asset) AND s.source_address=_source_address AND s.token=_token AND s.expires_at>clock_timestamp());
END $$;
CREATE OR REPLACE FUNCTION public.abort_asset_capacity(_user_id uuid,_asset text,_source_address text,_token uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 _source_address:=public.capacity_address(_source_address);
 PERFORM pg_advisory_xact_lock(hashtext('capacity:'||_user_id::text||':'||upper(_asset)||':'||_source_address));
 DELETE FROM public.asset_capacity_sessions WHERE user_id=_user_id AND asset=upper(_asset) AND source_address=_source_address AND token=_token;
END $$;

CREATE OR REPLACE FUNCTION public.acquire_asset_capacity(_user_id uuid,_owner_kind text,_owner_id uuid,_holds jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE h RECORD; existing public.asset_capacity_holds; other numeric; own numeric; wanted numeric; result jsonb:='[]'::jsonb; had boolean; new_id uuid; _replace boolean;
 _asset text; _address text; _phase text; _amount numeric; _balance numeric; _session uuid;
BEGIN
 IF _user_id IS NULL OR _owner_id IS NULL OR _owner_kind IS NULL OR _owner_kind!~'^[a-z_]+$' OR jsonb_typeof(_holds) IS DISTINCT FROM 'array' OR jsonb_array_length(_holds)<1 OR jsonb_array_length(_holds)>8 THEN RAISE EXCEPTION 'Invalid capacity reservation'; END IF;
 FOR h IN SELECT value FROM jsonb_array_elements(_holds) ORDER BY upper(value->>'asset'),public.capacity_address(value->>'source_address') LOOP PERFORM pg_advisory_xact_lock(hashtext('capacity:'||_user_id::text||':'||upper(h.value->>'asset')||':'||public.capacity_address(h.value->>'source_address'))); END LOOP;
 FOR h IN SELECT value FROM jsonb_array_elements(_holds) LOOP
  _asset:=upper(h.value->>'asset'); _address:=public.capacity_address(h.value->>'source_address'); _phase:=h.value->>'phase'; _replace:=COALESCE((h.value->>'replace')::boolean,false);
  _amount:=(h.value->>'amount')::numeric; _balance:=(h.value->>'observed_balance')::numeric; _session:=(h.value->>'session')::uuid;
  IF _asset IS NULL OR length(_asset)>180 OR _address IS NULL OR length(_address)>220 OR _phase IS NULL OR _phase!~'^[a-z0-9_]+$' OR _amount IS NULL OR _amount<=0 OR _amount='NaN' OR _balance IS NULL OR _balance<0 OR _balance='NaN' OR _session IS NULL THEN RAISE EXCEPTION 'Invalid capacity terms'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.asset_capacity_sessions s WHERE s.user_id=_user_id AND s.asset=_asset AND s.source_address=_address AND s.token=_session AND s.expires_at>clock_timestamp()) THEN RAISE EXCEPTION 'Capacity observation expired; read the balance again'; END IF;
  SELECT * INTO existing FROM public.asset_capacity_holds x WHERE x.user_id=_user_id AND x.owner_kind=_owner_kind AND x.owner_id=_owner_id AND x.phase=_phase AND x.asset=_asset AND x.source_address=_address AND x.released_at IS NULL FOR UPDATE;
  had:=FOUND;
  SELECT COALESCE(sum(x.amount),0) INTO other FROM public.asset_capacity_holds x WHERE x.user_id=_user_id AND x.asset=_asset AND x.source_address=_address AND x.released_at IS NULL AND NOT(x.owner_kind=_owner_kind AND x.owner_id=_owner_id);
  SELECT COALESCE(sum(x.amount),0) INTO own FROM public.asset_capacity_holds x WHERE x.user_id=_user_id AND x.asset=_asset AND x.source_address=_address AND x.released_at IS NULL AND x.owner_kind=_owner_kind AND x.owner_id=_owner_id AND x.id IS DISTINCT FROM existing.id;
  wanted:=own+_amount; IF had AND NOT _replace THEN wanted:=own+greatest(existing.amount,_amount); END IF;
  IF _balance<other+wanted THEN RAISE EXCEPTION 'Some % coins are already committed to another payment. Nothing was sent.',_asset; END IF;
  IF had THEN UPDATE public.asset_capacity_holds x SET amount=CASE WHEN _replace THEN _amount ELSE greatest(x.amount,_amount) END,observed_balance=_balance,updated_at=now() WHERE x.id=existing.id RETURNING x.id INTO new_id;
  ELSE INSERT INTO public.asset_capacity_holds(user_id,owner_kind,owner_id,phase,asset,source_address,amount,observed_balance) VALUES(_user_id,_owner_kind,_owner_id,_phase,_asset,_address,_amount,_balance) RETURNING id INTO new_id; END IF;
  result:=result||jsonb_build_array(new_id);
 END LOOP;
 DELETE FROM public.asset_capacity_sessions s WHERE s.user_id=_user_id AND EXISTS(SELECT 1 FROM jsonb_array_elements(_holds) elements WHERE upper(elements.value->>'asset')=s.asset AND public.capacity_address(elements.value->>'source_address')=s.source_address AND (elements.value->>'session')::uuid=s.token);
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.assert_tsd_child_capacity(_route_id uuid,_asset text,_source_address text,_amount numeric) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE held numeric;
BEGIN
 IF _amount IS NULL OR _amount<=0 OR _amount='NaN' THEN RAISE EXCEPTION 'Invalid TSD child capacity'; END IF;
 _source_address:=public.capacity_address(_source_address);
 PERFORM pg_advisory_xact_lock(hashtext('capacity:'||(SELECT user_id FROM public.tsd_routes WHERE id=_route_id)::text||':'||upper(_asset)||':'||_source_address));
 SELECT COALESCE(sum(amount),0) INTO held FROM public.asset_capacity_holds WHERE owner_kind='tsd_route' AND owner_id=_route_id AND asset=upper(_asset) AND source_address=_source_address AND released_at IS NULL;
 IF held<_amount THEN RAISE EXCEPTION 'The parent TSD swap has not reserved these coins. Nothing was sent.'; END IF;
END $$;

UPDATE public.asset_capacity_holds SET source_address=public.capacity_address(source_address) WHERE source_address IS DISTINCT FROM public.capacity_address(source_address);
UPDATE public.asset_capacity_sessions SET source_address=public.capacity_address(source_address) WHERE source_address IS DISTINCT FROM public.capacity_address(source_address);

CREATE FUNCTION public.p2p_capacity_release() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF (NEW.released_at IS NOT NULL AND NEW.release_txid IS NOT NULL) OR (NEW.cancelled_at IS NOT NULL AND NEW.release_txid IS NULL) THEN PERFORM public.release_asset_capacity('p2p_trade',NEW.id,'P2P final outcome'); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER p2p_capacity_release AFTER UPDATE OF status,released_at,cancelled_at,release_txid ON public.p2p_trades FOR EACH ROW EXECUTE FUNCTION public.p2p_capacity_release();

REVOKE ALL ON FUNCTION public.capacity_address(text),public.p2p_capacity_release() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.capacity_address(text) TO service_role;