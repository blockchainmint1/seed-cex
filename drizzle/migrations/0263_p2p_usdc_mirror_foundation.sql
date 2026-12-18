ALTER TABLE public.p2p_offers ADD COLUMN mirror_usdc boolean NOT NULL DEFAULT false;
ALTER TABLE public.p2p_offers ADD CONSTRAINT p2p_offers_mirror_tsd_sell CHECK (NOT mirror_usdc OR (asset='TSD' AND side='sell'));
ALTER TABLE public.p2p_trades ADD COLUMN reserve_asset text, ADD COLUMN reserve_amount numeric, ADD COLUMN conversion_route_id uuid;
ALTER TABLE public.p2p_trades ADD CONSTRAINT p2p_mirror_trade_terms CHECK (
  (reserve_asset IS NULL AND reserve_amount IS NULL AND conversion_route_id IS NULL)
  OR (asset='USDC' AND reserve_asset='TSD' AND reserve_amount>0)
);
CREATE UNIQUE INDEX p2p_trades_conversion_route_once ON public.p2p_trades(conversion_route_id) WHERE conversion_route_id IS NOT NULL;
CREATE INDEX p2p_trades_mirror_seller_live ON public.p2p_trades(seller_id,status) WHERE reserve_asset='TSD';
COMMENT ON COLUMN public.p2p_trades.reserve_asset IS 'NULL = ordinary trade. TSD = mirrored USDC sale reserved from the seller TSD pot.';
COMMENT ON COLUMN public.p2p_trades.reserve_amount IS 'Maximum TSD committed to a mirrored USDC sale, including the conversion cushion.';
COMMENT ON COLUMN public.p2p_trades.conversion_route_id IS 'Write-once TSD-to-USDC route for this mirrored P2P trade.';

CREATE TABLE public.p2p_mirror_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trade_id uuid NOT NULL UNIQUE REFERENCES public.p2p_trades(id),
  route_id uuid NOT NULL UNIQUE REFERENCES public.tsd_routes(id),
  approval_id uuid NOT NULL UNIQUE REFERENCES public.send_approvals(id),
  txid text NOT NULL UNIQUE,
  raw text NOT NULL,
  chain text NOT NULL,
  nonce bigint NOT NULL,
  from_address text NOT NULL,
  to_address text NOT NULL,
  amount numeric NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.p2p_mirror_payments TO service_role;
REVOKE ALL ON public.p2p_mirror_payments FROM PUBLIC, anon, authenticated;
ALTER TABLE public.p2p_mirror_payments ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.p2p_mirror_payments IS 'Server-only exact signed evidence for the one USDC delivery of a mirrored P2P trade. Never browser-readable.';

CREATE OR REPLACE FUNCTION public.p2p_mirror_approval_matches(t public.p2p_trades,a public.send_approvals) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public AS $$
 SELECT COALESCE(t.asset='USDC' AND t.reserve_asset='TSD' AND t.reserve_amount>0
  AND a.user_id=t.seller_id AND a.purpose='p2p_release' AND a.ref_id=t.id
  AND a.leg='usdc' AND a.asset='USDC' AND a.amount=t.crypto_amount AND a.to_address=t.buyer_address
  AND a.meta->>'mirror_kind'='usdc_from_tsd' AND a.meta->>'reserve_asset'='TSD'
  AND (a.meta->>'reserve_amount')::numeric=t.reserve_amount
  AND a.meta->>'txc_address' IS NOT NULL
  AND lower(a.meta->>'evm_address')=lower(a.from_address)
  AND (a.needs_pin OR a.needs_tap)
  AND (NOT a.needs_pin OR a.pin_verified_at IS NOT NULL)
  AND (NOT a.needs_tap OR a.tap_verified_at IS NOT NULL),false)
$$;
REVOKE ALL ON FUNCTION public.p2p_mirror_approval_matches(public.p2p_trades,public.send_approvals) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.p2p_mirror_approval_matches(public.p2p_trades,public.send_approvals) TO service_role;

CREATE OR REPLACE FUNCTION public.p2p_mirror_consent(r public.tsd_routes) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(
  SELECT 1 FROM public.p2p_trades t JOIN public.send_approvals a ON a.id=r.approval_id
  WHERE t.id=r.parent_id AND t.conversion_route_id=r.id AND t.seller_id=r.user_id
   AND r.direction='buy' AND r.coin='USDC' AND r.coin_asset='ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48'
   AND r.amount_in>0 AND r.amount_in<=t.reserve_amount AND r.shown_out=t.crypto_amount AND r.shown_usdc=t.crypto_amount
   AND lower(r.coin_address)=lower(r.evm_address) AND lower(a.from_address)=lower(r.evm_address)
   AND a.status='used' AND a.used_at IS NOT NULL
   AND public.p2p_mirror_approval_matches(t,a)
   AND a.meta->>'txc_address'=r.txc_address
   AND (a.error IS NULL OR (a.status='used' AND a.used_at IS NOT NULL))
 )
$$;
REVOKE ALL ON FUNCTION public.p2p_mirror_consent(public.tsd_routes) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.p2p_mirror_consent(public.tsd_routes) TO service_role;

CREATE OR REPLACE FUNCTION public.tsd_payment_consent(r public.tsd_routes) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT (public.tsd_initial_consent(r) OR public.p2p_mirror_consent(r)) AND (r.approval_origin<>'ai' OR EXISTS(
  SELECT 1 FROM public.ai_plan_moves m JOIN public.ai_plan_checks c ON c.id=m.check_id JOIN public.ai_plans p ON p.id=m.plan_id
  WHERE m.id=r.ai_move_id AND m.route_id=r.id AND m.user_id=r.user_id AND m.status='running'
   AND c.exec_status IN ('approved','running') AND p.execute=true AND p.status='locked'))
$$;
CREATE OR REPLACE FUNCTION public.tsd_route_authorized(_id uuid,_user_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM public.tsd_routes r WHERE r.id=_id AND r.user_id=_user_id AND r.authorized_at IS NOT NULL
  AND (public.tsd_initial_consent(r) OR public.p2p_mirror_consent(r))
  AND (r.approved_fresh_out IS NULL OR (r.revision_authorized_at IS NOT NULL AND EXISTS(
   SELECT 1 FROM public.send_approvals a WHERE a.id=r.revision_approval_id AND a.status='used' AND a.used_at IS NOT NULL AND public.tsd_revision_matches(r,a)))))
$$;

DO $guard$
DECLARE src text:=pg_get_functiondef('public.tsd_route_approval_guard()'::regprocedure);
BEGIN
 ASSERT position('NEW.approval_origin NOT IN (''standalone'',''dex'',''hype'')' IN src)>0, 'mirror origin anchor missing';
 src:=replace(src,'NEW.approval_origin NOT IN (''standalone'',''dex'',''hype'')','NEW.approval_origin NOT IN (''standalone'',''dex'',''hype'',''p2p_mirror'')');
 EXECUTE src;
END $guard$;

CREATE OR REPLACE FUNCTION public.reserve_p2p_mirror_route(
 _trade uuid,_approval uuid,_amount_in numeric,_shown_out numeric,_bridge_fee_bps integer,_fee_txc numeric,_capacity jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
 t public.p2p_trades; a public.send_approvals; r public.tsd_routes; rid uuid;
BEGIN
 IF !(_amount_in>0) OR !(_shown_out>0) OR _bridge_fee_bps<0 OR _bridge_fee_bps>100 OR !(_fee_txc>0) OR jsonb_typeof(_capacity) IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'Invalid mirrored conversion terms';
 END IF;
 SELECT * INTO t FROM public.p2p_trades WHERE id=_trade FOR UPDATE;
 IF NOT FOUND OR t.asset<>'USDC' OR t.reserve_asset<>'TSD' OR t.status NOT IN ('open','paid','disputed') THEN RAISE EXCEPTION 'This mirrored trade cannot start conversion'; END IF;
 IF _amount_in>t.reserve_amount OR _shown_out<>t.crypto_amount THEN RAISE EXCEPTION 'The conversion exceeds the approved TSD cushion or changes the USDC payout'; END IF;
 SELECT * INTO a FROM public.send_approvals WHERE id=_approval FOR UPDATE;
 IF NOT FOUND OR a.status<>'used' OR a.used_at IS NULL OR NOT public.p2p_mirror_approval_matches(t,a) THEN RAISE EXCEPTION 'The mirrored sale has no matching consumed owner approval'; END IF;
 IF t.conversion_route_id IS NOT NULL THEN
  SELECT * INTO r FROM public.tsd_routes WHERE id=t.conversion_route_id;
  IF NOT FOUND OR r.parent_id<>t.id OR r.approval_origin<>'p2p_mirror' OR r.approval_id<>a.id OR r.amount_in<>_amount_in OR r.shown_out<>_shown_out OR r.bridge_fee_bps<>_bridge_fee_bps THEN
   RAISE EXCEPTION 'The existing conversion has different immutable terms';
  END IF;
  RETURN r.id;
 END IF;
 INSERT INTO public.tsd_routes(
  user_id,link_id,direction,coin,coin_asset,amount_in,amount_usd,shown_usdc,shown_out,bridge_fee_bps,
  txc_address,evm_address,coin_address,protocol,parent_id,approval_origin,approval_id,fee_eth_hold,fee_txc_hold,fee_hold_initialized_at
 ) VALUES(
  t.seller_id,a.link_id,'buy','USDC','ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48',_amount_in,_amount_in,_shown_out,_shown_out,_bridge_fee_bps,
  a.meta->>'txc_address',a.from_address,a.from_address,'thorchain',t.id,'p2p_mirror',a.id,0,_fee_txc,transaction_timestamp()
 ) RETURNING id INTO rid;
 UPDATE public.p2p_trades SET conversion_route_id=rid WHERE id=t.id;
 PERFORM public.acquire_asset_capacity(t.seller_id,'tsd_route',rid,_capacity);
 RETURN rid;
END $$;
REVOKE ALL ON FUNCTION public.reserve_p2p_mirror_route(uuid,uuid,numeric,numeric,integer,numeric,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_p2p_mirror_route(uuid,uuid,numeric,numeric,integer,numeric,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.record_p2p_mirror_payment(_route uuid,_txid text,_raw text,_chain text,_nonce bigint)
RETURNS public.p2p_mirror_payments LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.tsd_routes; t public.p2p_trades; a public.send_approvals; existing public.p2p_mirror_payments; inserted public.p2p_mirror_payments;
BEGIN
 IF _txid!~'^0x[0-9a-fA-F]{64}$' OR _raw!~'^0x([0-9a-fA-F]{2})+$' OR _chain<>'ethereum' OR _nonce<0 THEN RAISE EXCEPTION 'Invalid mirrored payment evidence'; END IF;
 SELECT * INTO r FROM public.tsd_routes WHERE id=_route FOR UPDATE;
 IF NOT FOUND OR r.approval_origin<>'p2p_mirror' OR NOT public.p2p_mirror_consent(r) THEN RAISE EXCEPTION 'The mirrored conversion is not authorized'; END IF;
 SELECT * INTO t FROM public.p2p_trades WHERE id=r.parent_id FOR UPDATE;
 SELECT * INTO a FROM public.send_approvals WHERE id=r.approval_id FOR UPDATE;
 SELECT * INTO existing FROM public.p2p_mirror_payments WHERE trade_id=t.id FOR UPDATE;
 IF existing.id IS NOT NULL THEN
  IF existing.route_id<>r.id OR existing.approval_id<>a.id OR existing.txid<>_txid OR existing.raw<>_raw OR existing.chain<>_chain OR existing.nonce<>_nonce THEN RAISE EXCEPTION 'Different mirrored payment evidence already exists'; END IF;
  RETURN existing;
 END IF;
 INSERT INTO public.p2p_mirror_payments(trade_id,route_id,approval_id,txid,raw,chain,nonce,from_address,to_address,amount)
 VALUES(t.id,r.id,a.id,_txid,_raw,_chain,_nonce,a.from_address,t.buyer_address,t.crypto_amount) RETURNING * INTO inserted;
 RETURN inserted;
END $$;
REVOKE ALL ON FUNCTION public.record_p2p_mirror_payment(uuid,text,text,text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_p2p_mirror_payment(uuid,text,text,text,bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.swap_daily_used_usd(_user_id uuid,_exclude_route uuid) RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT COALESCE(SUM(amount_usd),0) FROM(
  SELECT amount_usd FROM public.swap_sends WHERE user_id=_user_id AND status<>'failed' AND created_at>now()-interval '24 hours'
  UNION ALL SELECT amount_usd FROM public.tsd_routes WHERE user_id=_user_id AND stage<>'failed' AND swap_send_id IS NULL AND approval_origin<>'p2p_mirror' AND (_exclude_route IS NULL OR id<>_exclude_route) AND created_at>now()-interval '24 hours'
  UNION ALL SELECT amount_usd FROM public.evm_bridge_transfers WHERE user_id=_user_id AND status NOT IN ('failed','declined','expired','cancelled') AND created_at>now()-interval '24 hours')u
$$;

DO $release$
DECLARE src text; needle text;
BEGIN
 src:=pg_get_functiondef('public.claim_p2p_release(uuid)'::regprocedure);
 needle:='  IF NOT (';
 ASSERT position(needle IN src)>0, 'claim mirror anchor missing';
 src:=replace(src,needle,'  IF t.reserve_asset IS NOT NULL AND NOT public.p2p_mirror_approval_matches(t,a) THEN
    RAISE EXCEPTION ''The mirror approval does not match the maximum TSD spend and pockets'';
  END IF;
'||needle);
 EXECUTE src;

 src:=pg_get_functiondef('public.guard_p2p_release_request(uuid)'::regprocedure);
 needle:='  IF a.meta ? ''forced_by_admin'' THEN RETURN; END IF;';
 ASSERT position(needle IN src)>0, 'request mirror anchor missing';
 src:=replace(src,needle,'  IF t.reserve_asset IS NOT NULL AND EXISTS (SELECT 1 FROM public.send_approvals x WHERE x.purpose=''p2p_release'' AND x.ref_id=t.id AND x.status=''used'') THEN
    RAISE EXCEPTION ''The mirrored conversion has already started; no replacement approval is allowed'';
  END IF;
'||needle);
 EXECUTE src;

 src:=pg_get_functiondef('public.cancel_p2p_trade(uuid,uuid,text)'::regprocedure);
 needle:='  UPDATE public.p2p_trades';
 ASSERT position(needle IN src)>0, 'cancel mirror anchor missing';
 src:=replace(src,needle,'  IF t.reserve_asset IS NOT NULL AND (t.conversion_route_id IS NOT NULL OR EXISTS (
    SELECT 1 FROM public.send_approvals a WHERE a.purpose=''p2p_release'' AND a.ref_id=t.id AND a.status=''used''
  )) THEN
    RAISE EXCEPTION ''The mirrored conversion has started; the buyer waits for USDC and this trade cannot be cancelled'';
  END IF;
'||needle);
 EXECUTE src;

 src:=pg_get_functiondef('public.force_p2p_release(uuid,uuid,timestamptz,uuid,uuid,text,text)'::regprocedure);
 needle:='  IF NOT FOUND OR t.status <> ''disputed'' THEN';
 ASSERT position(needle IN src)>0, 'force mirror anchor missing';
 src:=replace(src,needle,'  IF t.reserve_asset IS NOT NULL THEN RAISE EXCEPTION ''A mirrored sale must finish its original USDC conversion; emergency direct delivery is not allowed''; END IF;
'||needle);
 EXECUTE src;
END $release$;

CREATE OR REPLACE FUNCTION public.p2p_mirror_terms_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.reserve_asset IS DISTINCT FROM OLD.reserve_asset OR NEW.reserve_amount IS DISTINCT FROM OLD.reserve_amount THEN RAISE EXCEPTION 'Mirrored reservation terms are immutable'; END IF;
  IF OLD.conversion_route_id IS NOT NULL AND NEW.conversion_route_id IS DISTINCT FROM OLD.conversion_route_id THEN RAISE EXCEPTION 'The mirrored conversion link is write-once'; END IF;
 END IF;
 IF NEW.reserve_asset IS NOT NULL AND (NEW.asset<>'USDC' OR NEW.reserve_asset<>'TSD' OR !(NEW.reserve_amount>0)) THEN RAISE EXCEPTION 'Invalid mirrored reservation'; END IF;
 IF NEW.conversion_route_id IS NOT NULL AND NEW.reserve_asset IS NULL THEN RAISE EXCEPTION 'An ordinary trade cannot link a mirrored conversion'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER p2p_mirror_terms_guard BEFORE INSERT OR UPDATE ON public.p2p_trades FOR EACH ROW EXECUTE FUNCTION public.p2p_mirror_terms_guard();
