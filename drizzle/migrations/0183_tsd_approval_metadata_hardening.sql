-- TP1 foundation hardening, with rollback-only regression checks. This does not enable TSD swaps.
CREATE OR REPLACE FUNCTION public.tsd_approval_meta_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE r public.tsd_routes;
BEGIN
 IF (OLD.meta->>'route_kind'='tsd_route' OR NEW.meta->>'route_kind'='tsd_route'
     OR OLD.leg LIKE 'tsd_route:%' OR NEW.leg LIKE 'tsd_route:%') THEN
  IF NEW.meta IS DISTINCT FROM OLD.meta THEN RAISE EXCEPTION 'TSD approved metadata cannot change'; END IF;
  IF OLD.used_at IS NOT NULL AND NEW.used_at IS DISTINCT FROM OLD.used_at THEN RAISE EXCEPTION 'TSD approval consumption cannot change'; END IF;
  IF NEW.status='used' AND OLD.status IS DISTINCT FROM 'used' THEN
   SELECT * INTO r FROM public.tsd_routes WHERE id=NEW.ref_id AND approval_id=NEW.id;
   IF NOT FOUND OR OLD.status<>'approved' OR NEW.expires_at<=now() OR NEW.used_at IS DISTINCT FROM now()
     OR NOT public.tsd_approval_matches(r,NEW) THEN RAISE EXCEPTION 'TSD approval cannot be consumed without matching live consent'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END $$;

-- These records exist only inside a rolled-back subtransaction; no account, wallet, message or payment is created.
DO $$
DECLARE rid uuid:=gen_random_uuid(); aid uuid:=gen_random_uuid(); uid uuid:=gen_random_uuid(); lid uuid:=gen_random_uuid();
 r public.tsd_routes; rejected boolean; apstatus text;
BEGIN
 BEGIN
  INSERT INTO public.tsd_routes(id,user_id,link_id,direction,coin,coin_asset,amount_in,amount_usd,shown_usdc,shown_out,txc_address,evm_address,coin_address)
   VALUES(rid,uid,lid,'buy','BTC','BTC.BTC',350,350,350,0.0076,'txc-test','evm-test','btc-test') RETURNING * INTO r;
  rejected:=false;
  BEGIN UPDATE public.tsd_routes SET stage='sending_tsd' WHERE id=rid;
  EXCEPTION WHEN raise_exception THEN rejected:=true; END;
  IF NOT rejected THEN RAISE EXCEPTION 'TEST FAILED: unapproved sending stage was allowed'; END IF;

  INSERT INTO public.send_approvals(id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,expires_at,meta)
   VALUES(aid,uid,lid,'swap_out',rid,'tsd_route:buy','TSD',350,'txc-test','btc-test',now()+interval '15 minutes',public.tsd_approval_terms(r));
  UPDATE public.tsd_routes SET approval_id=aid WHERE id=rid;
  IF public.authorize_tsd_route(rid,uid) THEN RAISE EXCEPTION 'TEST FAILED: pending approval authorized a route'; END IF;
  SELECT status INTO apstatus FROM public.send_approvals WHERE id=aid;
  IF apstatus<>'pending' THEN RAISE EXCEPTION 'TEST FAILED: failed authorization consumed approval'; END IF;

  rejected:=false;
  BEGIN UPDATE public.send_approvals SET meta=meta||'{"amount_in":351}'::jsonb WHERE id=aid;
  EXCEPTION WHEN raise_exception THEN rejected:=true; END;
  IF NOT rejected THEN RAISE EXCEPTION 'TEST FAILED: approved terms could change'; END IF;

  -- The normal approval's immutable leg already identifies a TSD request, even before a discriminator exists.
  INSERT INTO public.send_approvals(user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,expires_at)
   VALUES(uid,lid,'swap_out',gen_random_uuid(),'tsd_route:sell','USDC',350,'evm-test','txc-test',now()+interval '15 minutes');
  rejected:=false;
  BEGIN UPDATE public.send_approvals SET meta='{"route_kind":"tsd_route"}'::jsonb WHERE user_id=uid AND leg='tsd_route:sell';
  EXCEPTION WHEN raise_exception THEN rejected:=true; END;
  IF NOT rejected THEN RAISE EXCEPTION 'TEST FAILED: retroactive TSD consent was allowed'; END IF;

  UPDATE public.send_approvals SET tap_verified_at=now(),status='approved' WHERE id=aid;
  -- No linked wallet exists for this synthetic owner. Authorization must fail without consuming consent.
  IF public.authorize_tsd_route(rid,uid) THEN RAISE EXCEPTION 'TEST FAILED: unlinked wallet authorized'; END IF;
  SELECT status INTO apstatus FROM public.send_approvals WHERE id=aid;
  IF apstatus<>'approved' THEN RAISE EXCEPTION 'TEST FAILED: refused wallet consumed consent'; END IF;

  -- Exercise the stage/evidence triggers only, not a signer or wallet. All changes roll back below.
  UPDATE public.send_approvals SET status='used',used_at=now() WHERE id=aid;
  UPDATE public.tsd_routes SET authorized_at=now(),stage='sending_tsd' WHERE id=rid;
  IF NOT public.tsd_route_authorized(rid,uid) THEN RAISE EXCEPTION 'TEST FAILED: matching consumed evidence not recognized'; END IF;
  IF NOT public.authorize_tsd_route(rid,uid) THEN RAISE EXCEPTION 'TEST FAILED: repeat authorization not idempotent'; END IF;

  rejected:=false;
  BEGIN UPDATE public.tsd_routes SET amount_in=351 WHERE id=rid;
  EXCEPTION WHEN raise_exception THEN rejected:=true; END;
  IF NOT rejected THEN RAISE EXCEPTION 'TEST FAILED: route amount could change'; END IF;
  UPDATE public.tsd_routes SET tsd_txid='rollback-only-test-evidence' WHERE id=rid;
  rejected:=false;
  BEGIN UPDATE public.tsd_routes SET tsd_txid=NULL WHERE id=rid;
  EXCEPTION WHEN raise_exception THEN rejected:=true; END;
  IF NOT rejected THEN RAISE EXCEPTION 'TEST FAILED: signed evidence could be cleared'; END IF;

  RAISE EXCEPTION USING ERRCODE='P9999',MESSAGE='All rollback-only TSD guard checks passed';
 EXCEPTION WHEN SQLSTATE 'P9999' THEN NULL;
 END;
 RAISE NOTICE 'TSD rollback-only stage, metadata, consumption and evidence regressions passed';
END $$;