DROP FUNCTION public.assign_swap_signer(uuid);
CREATE OR REPLACE FUNCTION public.swap_signing_owner_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$ BEGIN
 IF OLD.signing_token IS NOT NULL AND (
   NEW.signing_token IS DISTINCT FROM OLD.signing_token
   OR NEW.parent_working_until IS DISTINCT FROM OLD.parent_working_until
   OR (NEW.signing_until IS DISTINCT FROM OLD.signing_until AND (OLD.signing_until IS NULL OR OLD.signing_until<=clock_timestamp() OR NEW.signing_until IS NULL OR NEW.signing_until<=OLD.signing_until))
 ) THEN RAISE EXCEPTION 'Signing ownership cannot be replaced, revived or shortened'; END IF;
 IF OLD.signing_token IS NULL AND NEW.signing_token IS NOT NULL AND (OLD.status<>'signing' OR OLD.txid IS NOT NULL OR OLD.approve_txid IS NOT NULL OR OLD.reset_txid IS NOT NULL OR EXISTS(SELECT 1 FROM public.swap_payment_evidence e WHERE e.swap_id=OLD.id)) THEN RAISE EXCEPTION 'Cannot take over historical evidence'; END IF;
 RETURN NEW; END $$;

CREATE FUNCTION public.assign_swap_signer(_id uuid,_owner uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE s public.swap_sends; token uuid; until_at timestamptz:=clock_timestamp()+interval '2 minutes'; parent_until timestamptz; created boolean:=false;
BEGIN
 SELECT * INTO s FROM public.swap_sends WHERE id=_id FOR UPDATE;
 IF NOT FOUND OR s.status<>'signing' THEN RAISE EXCEPTION 'Cannot take over a swap signer'; END IF;
 IF s.signing_token IS NOT NULL AND (_owner IS NULL OR s.signing_token IS DISTINCT FROM _owner OR s.signing_until IS NULL OR s.signing_until<=clock_timestamp()) THEN RAISE EXCEPTION 'Cannot take over or revive a swap signer'; END IF;
 IF s.signing_token IS NULL AND _owner IS NOT NULL THEN RAISE EXCEPTION 'Swap has no owned signer'; END IF;
 SELECT working_until INTO parent_until FROM public.tsd_routes WHERE id=s.parent_id AND user_id=s.user_id FOR SHARE;
 IF FOUND THEN
  IF parent_until IS NULL OR parent_until<=clock_timestamp() OR parent_until IS DISTINCT FROM s.parent_working_until OR NOT public.tsd_route_payment_allowed(s.parent_id,s.user_id) THEN RAISE EXCEPTION 'TSD parent is not claimed for payment'; END IF;
  until_at:=least(until_at,parent_until);
 END IF;
 IF until_at<=clock_timestamp() THEN RAISE EXCEPTION 'Swap signing ownership ended'; END IF;
 IF s.signing_token IS NULL THEN token:=gen_random_uuid(); created:=true; ELSE token:=s.signing_token; END IF;
 UPDATE public.swap_sends SET signing_token=token,signing_until=until_at,parent_working_until=parent_until WHERE id=s.id;
 RETURN jsonb_build_object('id',s.id,'created',created,'token',token,'until',until_at);
END $$;
REVOKE ALL ON FUNCTION public.assign_swap_signer(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.assign_swap_signer(uuid,uuid) TO service_role;

DO $$
DECLARE sid uuid:=gen_random_uuid(); expired_sid uuid:=gen_random_uuid(); owner uuid:=gen_random_uuid(); first jsonb; renewed jsonb;
BEGIN
 INSERT INTO public.swap_sends(id,user_id,protocol,pocket,from_asset,to_asset,amount_in,amount_usd,from_address,destination,vault,memo,status) VALUES(sid,gen_random_uuid(),'thorchain','EVM','ETH.USDC','BTC.BTC',1,1,'renewal-regression','renewal-destination','renewal-vault','', 'signing');
 first:=public.assign_swap_signer(sid);
 renewed:=public.assign_swap_signer(sid,(first->>'token')::uuid);
 IF (renewed->>'token')::uuid<>(first->>'token')::uuid OR (renewed->>'created')::boolean THEN RAISE EXCEPTION 'SG1 renewal changed ownership'; END IF;
 BEGIN
  PERFORM public.assign_swap_signer(sid,owner);
  RAISE EXCEPTION 'SG1 stolen renewal was accepted';
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM='SG1 stolen renewal was accepted' THEN RAISE; END IF;
 END;
 INSERT INTO public.swap_sends(id,user_id,protocol,pocket,from_asset,to_asset,amount_in,amount_usd,from_address,destination,vault,memo,status,signing_token,signing_until) VALUES(expired_sid,gen_random_uuid(),'thorchain','EVM','ETH.USDC','BTC.BTC',1,1,'expired-regression','expired-destination','expired-vault','', 'signing',owner,clock_timestamp()-interval '1 second');
 BEGIN
  PERFORM public.assign_swap_signer(expired_sid,owner);
  RAISE EXCEPTION 'SG1 expired renewal was accepted';
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM='SG1 expired renewal was accepted' THEN RAISE; END IF;
 END;
 BEGIN
  UPDATE public.swap_sends SET signing_until=clock_timestamp() WHERE id=sid;
  RAISE EXCEPTION 'SG1 lease shortening was accepted';
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM='SG1 lease shortening was accepted' THEN RAISE; END IF;
 END;
 DELETE FROM public.swap_sends WHERE id IN (sid,expired_sid);
END $$;