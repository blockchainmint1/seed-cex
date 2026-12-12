-- TP1 compound approvals, changed-price consent and restart ancestry. Global TSD pause remains unchanged.
ALTER TABLE public.tsd_routes
  ADD COLUMN revision_approval_id uuid REFERENCES public.send_approvals(id),
  ADD COLUMN revision_authorized_at timestamptz,
  ADD COLUMN approved_fresh_out numeric;
CREATE UNIQUE INDEX tsd_routes_parent_once ON public.tsd_routes(parent_id) WHERE parent_id IS NOT NULL;
CREATE UNIQUE INDEX tsd_routes_revision_approval_once ON public.tsd_routes(revision_approval_id) WHERE revision_approval_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.tsd_revision_terms(r public.tsd_routes) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=public AS $$
 SELECT jsonb_build_object(
  'route_kind','tsd_route_revision','route_id',r.id,'revision',1,
  'fresh_out',r.approved_fresh_out,'usdc_amount',r.usdc_amount,'resume_stage',r.resume_stage,
  'original',public.tsd_approval_terms(r))
$$;
CREATE OR REPLACE FUNCTION public.tsd_revision_matches(r public.tsd_routes,a public.send_approvals) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public AS $$
 SELECT COALESCE(r.approved_fresh_out IS NOT NULL AND r.resume_stage='swapping' AND r.approval_origin<>'legacy'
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

CREATE OR REPLACE FUNCTION public.tsd_initial_consent(r public.tsd_routes) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT CASE r.approval_origin
 WHEN 'standalone' THEN EXISTS(
  SELECT 1 FROM public.send_approvals a WHERE a.id=r.approval_id AND a.status='used' AND a.used_at IS NOT NULL AND public.tsd_approval_matches(r,a))
 WHEN 'ai' THEN EXISTS(
  SELECT 1 FROM public.ai_plan_moves m
  JOIN public.ai_plan_checks c ON c.id=m.check_id AND c.user_id=m.user_id AND c.plan_id=m.plan_id
  JOIN public.ai_plans p ON p.id=m.plan_id AND p.user_id=m.user_id
  WHERE m.id=r.ai_move_id AND m.route_id=r.id AND m.user_id=r.user_id AND m.status='running'
   AND m.side=r.direction AND m.swap_coin=r.coin AND r.amount_in>0 AND r.amount_in<=m.amount
   AND c.exec_status IN ('approved','running') AND c.exec_decided_at IS NOT NULL AND c.exec_decided_via IN ('site','telegram')
   AND p.execute=true AND p.status='locked' AND r.parent_id IS NULL AND r.approval_id IS NULL)
 WHEN 'dex' THEN EXISTS(
  SELECT 1 FROM public.dex_swaps d
  LEFT JOIN public.send_approvals a ON a.id=d.approval_id
  LEFT JOIN public.wrapped_chains w ON w.id=d.wrapped_chain_id
  LEFT JOIN public.send_approvals wa ON wa.id=w.approval_id
  WHERE d.id=r.parent_id AND d.user_id=r.user_id AND d.link_id=r.link_id AND d.tsd_side=r.direction
   AND r.coin='USDC' AND r.coin_asset='ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48'
   AND lower(d.from_address)=lower(r.evm_address) AND d.tsd_address=r.txc_address AND r.coin_address=CASE WHEN r.direction='buy' THEN r.evm_address ELSE r.txc_address END
   AND d.bridge_fee_bps=r.bridge_fee_bps
   AND ((r.direction='buy' AND d.amount_in=r.amount_in AND d.shown_leg_in_units IS NOT NULL
         AND r.shown_usdc=(d.shown_leg_in_units::numeric/1000000) AND d.status IN ('approved','bridging'))
     OR (r.direction='sell' AND d.swap_txid IS NOT NULL AND d.received_units IS NOT NULL
         AND r.amount_in=(d.received_units::numeric/1000000) AND d.status='minting'))
   AND ((a.id IS NOT NULL AND a.status='used' AND a.used_at IS NOT NULL AND a.purpose='dex_swap' AND a.ref_id=d.id
         AND a.user_id=r.user_id AND a.link_id=r.link_id AND a.amount=d.amount_in AND a.error IS NULL
         AND (NOT a.needs_pin OR a.pin_verified_at IS NOT NULL) AND (NOT a.needs_tap OR a.tap_verified_at IS NOT NULL))
     OR (w.id IS NOT NULL AND w.user_id=r.user_id AND w.link_id=r.link_id AND w.direction='buy' AND w.token_in='tsd'
         AND lower(w.pocket)=lower(d.from_address) AND w.txc_address=d.tsd_address AND w.amount_in=d.amount_in
         AND w.token_out IS NOT NULL AND lower(w.token_out)=lower(d.token_out) AND w.status IN ('approved','leg1')
         AND wa.status='used' AND wa.used_at IS NOT NULL AND wa.purpose='wrapped_chain' AND wa.ref_id=w.id
         AND wa.user_id=r.user_id AND wa.link_id=r.link_id AND wa.amount=w.amount_in AND wa.error IS NULL
         AND (NOT wa.needs_pin OR wa.pin_verified_at IS NOT NULL) AND (NOT wa.needs_tap OR wa.tap_verified_at IS NOT NULL))))
 WHEN 'hype' THEN EXISTS(
  SELECT 1 FROM public.hype_chains h JOIN public.send_approvals a ON a.id=h.approval_id
  WHERE h.id=r.parent_id AND h.user_id=r.user_id AND h.link_id=r.link_id AND h.via='tsd' AND r.coin='ETH'
   AND lower(h.pocket)=lower(r.evm_address)
   AND ((r.direction='buy' AND h.direction IN ('to_hype','to_ton','to_ton_usdt') AND h.amount_in=r.amount_in AND h.shown_mid=r.shown_out)
     OR (r.direction='sell' AND h.direction='from_hype' AND h.mid_handed IS NOT NULL AND h.mid_handed=r.amount_in))
   AND a.status='used' AND a.used_at IS NOT NULL AND a.purpose='hype_chain' AND a.ref_id=h.id
   AND a.user_id=r.user_id AND a.link_id=r.link_id AND a.amount=h.amount_in AND a.error IS NULL
   AND (NOT a.needs_pin OR a.pin_verified_at IS NOT NULL) AND (NOT a.needs_tap OR a.tap_verified_at IS NOT NULL))
 ELSE false END
$$;
REVOKE ALL ON FUNCTION public.tsd_revision_terms(public.tsd_routes),public.tsd_revision_matches(public.tsd_routes,public.send_approvals),public.tsd_initial_consent(public.tsd_routes) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tsd_revision_terms(public.tsd_routes),public.tsd_revision_matches(public.tsd_routes,public.send_approvals),public.tsd_initial_consent(public.tsd_routes) TO service_role;

CREATE OR REPLACE FUNCTION public.tsd_route_authorized(_id uuid,_user_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM public.tsd_routes r WHERE r.id=_id AND r.user_id=_user_id AND r.authorized_at IS NOT NULL
  AND public.tsd_initial_consent(r)
  AND (r.approved_fresh_out IS NULL OR (r.revision_authorized_at IS NOT NULL AND EXISTS(
   SELECT 1 FROM public.send_approvals a WHERE a.id=r.revision_approval_id AND a.status='used' AND a.used_at IS NOT NULL AND public.tsd_revision_matches(r,a)))))
$$;

CREATE OR REPLACE FUNCTION public.tsd_route_approval_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE a public.send_approvals;
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.approval_origin NOT IN ('standalone','dex','hype') OR NEW.stage<>'reserved' OR NEW.authorized_at IS NOT NULL
   OR NEW.revision_authorized_at IS NOT NULL OR NEW.approved_fresh_out IS NOT NULL
   OR NEW.tsd_txid IS NOT NULL OR NEW.usdc_txid IS NOT NULL OR NEW.swap_send_id IS NOT NULL OR NEW.gas_txid IS NOT NULL
   OR (NEW.approval_origin='standalone' AND (NEW.parent_id IS NOT NULL OR NEW.approval_id IS NOT NULL))
   OR (NEW.approval_origin<>'standalone' AND NEW.parent_id IS NULL) THEN
   RAISE EXCEPTION 'New TSD routes must wait for owner approval';
  END IF;
 ELSE
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.link_id IS DISTINCT FROM OLD.link_id
   OR public.tsd_approval_terms(NEW) IS DISTINCT FROM public.tsd_approval_terms(OLD)
   OR NEW.parent_id IS DISTINCT FROM OLD.parent_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
   RAISE EXCEPTION 'TSD approval terms and provenance cannot change';
  END IF;
  -- reserve_ai_tsd_route classifies its fresh, still-unapproved row in the same transaction.
  IF NEW.approval_origin IS DISTINCT FROM OLD.approval_origin OR NEW.ai_move_id IS DISTINCT FROM OLD.ai_move_id THEN
   IF NOT (OLD.approval_origin='standalone' AND NEW.approval_origin='ai' AND OLD.ai_move_id IS NULL AND NEW.ai_move_id IS NOT NULL
     AND OLD.stage='reserved' AND OLD.authorized_at IS NULL AND OLD.approval_id IS NULL AND OLD.tsd_txid IS NULL AND OLD.usdc_txid IS NULL AND OLD.swap_send_id IS NULL)
    OR NEW.approval_id IS NOT NULL OR NEW.parent_id IS NOT NULL THEN
    RAISE EXCEPTION 'TSD approval provenance cannot change';
   END IF;
  END IF;
  IF OLD.approval_id IS NOT NULL AND NEW.approval_id IS DISTINCT FROM OLD.approval_id THEN RAISE EXCEPTION 'TSD approval cannot be replaced'; END IF;
  IF OLD.authorized_at IS NOT NULL AND NEW.authorized_at IS DISTINCT FROM OLD.authorized_at THEN RAISE EXCEPTION 'TSD authorization cannot change'; END IF;
  IF OLD.revision_approval_id IS NOT NULL AND NEW.revision_approval_id IS DISTINCT FROM OLD.revision_approval_id THEN RAISE EXCEPTION 'TSD price approval cannot be replaced'; END IF;
  IF OLD.revision_authorized_at IS NOT NULL AND NEW.revision_authorized_at IS DISTINCT FROM OLD.revision_authorized_at THEN RAISE EXCEPTION 'TSD price authorization cannot change'; END IF;
  IF OLD.approved_fresh_out IS NOT NULL AND NEW.approved_fresh_out IS DISTINCT FROM OLD.approved_fresh_out THEN RAISE EXCEPTION 'Approved revised price cannot change'; END IF;
  IF OLD.fresh_out IS NOT NULL AND NEW.fresh_out IS DISTINCT FROM OLD.fresh_out THEN RAISE EXCEPTION 'Proposed revised price cannot change'; END IF;
  IF (NEW.revision_approval_id IS DISTINCT FROM OLD.revision_approval_id OR NEW.approved_fresh_out IS DISTINCT FROM OLD.approved_fresh_out)
   AND (OLD.stage<>'needs_ok' OR OLD.authorized_at IS NULL OR OLD.revision_approval_id IS NOT NULL OR OLD.approved_fresh_out IS NOT NULL OR NEW.approved_fresh_out IS NULL) THEN
   RAISE EXCEPTION 'A revised price needs a stopped, previously approved route';
  END IF;
  IF OLD.tsd_txid IS NOT NULL AND NEW.tsd_txid IS DISTINCT FROM OLD.tsd_txid THEN RAISE EXCEPTION 'TSD send evidence cannot change'; END IF;
  IF OLD.usdc_txid IS NOT NULL AND NEW.usdc_txid IS DISTINCT FROM OLD.usdc_txid THEN RAISE EXCEPTION 'USDC send evidence cannot change'; END IF;
  IF OLD.swap_send_id IS NOT NULL AND NEW.swap_send_id IS DISTINCT FROM OLD.swap_send_id THEN RAISE EXCEPTION 'TSD child evidence cannot change'; END IF;
 END IF;
 IF NEW.authorized_at IS NOT NULL OR (TG_OP='UPDATE' AND (
   (NEW.stage IS DISTINCT FROM OLD.stage AND NEW.stage IN ('sending_tsd','swapping','minting','gas_pending'))
   OR NEW.tsd_txid IS DISTINCT FROM OLD.tsd_txid OR NEW.usdc_txid IS DISTINCT FROM OLD.usdc_txid
   OR NEW.swap_send_id IS DISTINCT FROM OLD.swap_send_id OR NEW.gas_txid IS DISTINCT FROM OLD.gas_txid)) THEN
  IF NEW.authorized_at IS NULL OR NOT public.tsd_initial_consent(NEW) THEN RAISE EXCEPTION 'This TSD route has no matching consumed owner approval'; END IF;
 END IF;
 IF TG_OP='UPDATE' AND OLD.stage='needs_ok' AND NEW.stage='swapping' AND NEW.revision_authorized_at IS NULL THEN
  RAISE EXCEPTION 'A changed price needs fresh owner approval';
 END IF;
 IF NEW.revision_authorized_at IS NOT NULL THEN
  SELECT * INTO a FROM public.send_approvals WHERE id=NEW.revision_approval_id;
  IF NEW.authorized_at IS NULL OR NEW.stage<>'swapping' OR a.status IS DISTINCT FROM 'used' OR a.used_at IS NULL OR NOT public.tsd_revision_matches(NEW,a) THEN
   RAISE EXCEPTION 'This revised price has no matching consumed owner approval';
  END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.authorize_tsd_route(_id uuid,_user_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.tsd_routes; a public.send_approvals;
BEGIN
 SELECT * INTO r FROM public.tsd_routes WHERE id=_id AND user_id=_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TSD route not found'; END IF;
 IF r.stage='needs_ok' THEN
  IF r.authorized_at IS NULL OR r.revision_authorized_at IS NOT NULL OR r.approved_fresh_out IS NULL OR r.resume_stage<>'swapping' THEN RETURN false; END IF;
  SELECT * INTO a FROM public.send_approvals WHERE id=r.revision_approval_id FOR UPDATE;
  IF NOT FOUND OR a.status<>'approved' OR a.expires_at<=now() OR NOT public.tsd_revision_matches(r,a) THEN RETURN false; END IF;
  UPDATE public.send_approvals SET status='used',used_at=now() WHERE id=a.id;
  UPDATE public.tsd_routes SET revision_authorized_at=now(),stage='swapping',step_at=now(),error=NULL,updated_at=now() WHERE id=r.id;
  RETURN true;
 END IF;
 IF r.authorized_at IS NOT NULL THEN
  IF NOT public.tsd_route_authorized(_id,_user_id) THEN RAISE EXCEPTION 'TSD authorization evidence is invalid'; END IF;
  RETURN true;
 END IF;
 IF r.stage<>'reserved' OR r.tsd_txid IS NOT NULL OR r.usdc_txid IS NOT NULL OR r.swap_send_id IS NOT NULL THEN RETURN false; END IF;
 IF r.approval_origin='standalone' THEN
  SELECT * INTO a FROM public.send_approvals WHERE id=r.approval_id FOR UPDATE;
  IF NOT FOUND OR a.status<>'approved' OR a.expires_at<=now() OR NOT public.tsd_approval_matches(r,a) THEN RETURN false; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.hme_links WHERE id=r.link_id AND user_id=r.user_id AND status='active') THEN RETURN false; END IF;
  UPDATE public.send_approvals SET status='used',used_at=now() WHERE id=a.id;
 ELSIF NOT public.tsd_initial_consent(r) THEN RETURN false;
 END IF;
 UPDATE public.tsd_routes SET authorized_at=now(),updated_at=now() WHERE id=r.id;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.tsd_approval_meta_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
DECLARE r public.tsd_routes;
BEGIN
 IF (OLD.meta->>'route_kind' IN ('tsd_route','tsd_route_revision') OR NEW.meta->>'route_kind' IN ('tsd_route','tsd_route_revision')
   OR OLD.leg LIKE 'tsd_route:%' OR NEW.leg LIKE 'tsd_route:%') THEN
  IF NEW.meta IS DISTINCT FROM OLD.meta THEN RAISE EXCEPTION 'TSD approved metadata cannot change'; END IF;
  IF OLD.used_at IS NOT NULL AND NEW.used_at IS DISTINCT FROM OLD.used_at THEN RAISE EXCEPTION 'TSD approval consumption cannot change'; END IF;
  IF NEW.status='used' AND OLD.status IS DISTINCT FROM 'used' THEN
   IF NEW.leg='tsd_route:revision' THEN
    SELECT * INTO r FROM public.tsd_routes WHERE id=NEW.ref_id AND revision_approval_id=NEW.id;
    IF NOT FOUND OR OLD.status<>'approved' OR NEW.expires_at<=now() OR NEW.used_at IS DISTINCT FROM now() OR NOT public.tsd_revision_matches(r,NEW) THEN
     RAISE EXCEPTION 'TSD price approval cannot be consumed without matching live consent';
    END IF;
   ELSE
    SELECT * INTO r FROM public.tsd_routes WHERE id=NEW.ref_id AND approval_id=NEW.id;
    IF NOT FOUND OR OLD.status<>'approved' OR NEW.expires_at<=now() OR NEW.used_at IS DISTINCT FROM now() OR NOT public.tsd_approval_matches(r,NEW) THEN
     RAISE EXCEPTION 'TSD approval cannot be consumed without matching live consent';
    END IF;
   END IF;
  END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.reserve_tsd_route(_user_id uuid,_link_id uuid,_direction text,_coin text,_coin_asset text,_amount_in numeric,_amount_usd numeric,_shown_usdc numeric,_shown_out numeric,_bridge_fee_bps integer,_txc_address text,_evm_address text,_coin_address text,_per_swap_max_usd numeric,_daily_max_usd numeric,_protocol text,_parent_id uuid DEFAULT NULL)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _used numeric; _id uuid; _open int; _origin text:='standalone'; _approval uuid; _existing public.tsd_routes;
BEGIN
 IF _protocol NOT IN ('thorchain','maya') THEN RAISE EXCEPTION 'Unknown swap network.'; END IF;
 IF _parent_id IS NOT NULL THEN
  SELECT * INTO _existing FROM public.tsd_routes WHERE parent_id=_parent_id;
  IF FOUND THEN
   IF _existing.user_id=_user_id AND _existing.link_id=_link_id AND _existing.direction=_direction AND _existing.coin=_coin
    AND _existing.coin_asset=_coin_asset AND _existing.amount_in=_amount_in AND _existing.shown_usdc=_shown_usdc AND _existing.shown_out=_shown_out
    AND _existing.bridge_fee_bps=_bridge_fee_bps AND _existing.txc_address=_txc_address AND _existing.evm_address=_evm_address AND _existing.coin_address=_coin_address THEN RETURN _existing.id; END IF;
   RAISE EXCEPTION 'This parent already has a different TSD step.';
  END IF;
  SELECT d.approval_id INTO _approval FROM public.dex_swaps d WHERE d.id=_parent_id AND d.user_id=_user_id AND d.link_id=_link_id
   AND d.tsd_side=_direction AND d.status IN ('approved','swapping');
  IF FOUND THEN _origin:='dex';
  ELSE
   SELECT h.approval_id INTO _approval FROM public.hype_chains h WHERE h.id=_parent_id AND h.user_id=_user_id AND h.link_id=_link_id AND h.via='tsd' AND h.status IN ('approved','mid');
   IF FOUND THEN _origin:='hype'; ELSE RAISE EXCEPTION 'This swap is not approved for a TSD step.'; END IF;
  END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtext('swap_send:'||_user_id::text));
 UPDATE public.tsd_routes SET stage='failed',error=COALESCE(error,'Did not start; nothing was sent'),updated_at=now()
  WHERE user_id=_user_id AND stage='reserved' AND authorized_at IS NULL AND tsd_txid IS NULL AND usdc_txid IS NULL AND swap_send_id IS NULL AND created_at<now()-interval '15 minutes';
 IF EXISTS(SELECT 1 FROM public.tsd_routes WHERE user_id=_user_id AND stage NOT IN ('done','refunded','kept_usdc','failed')
   AND ((direction='buy' AND tsd_txid IS NULL AND (CASE WHEN stage='gas_pending' THEN resume_stage ELSE stage END) IN ('reserved','sending_tsd'))
    OR (direction='sell' AND swap_send_id IS NULL AND usdc_txid IS NULL AND (CASE WHEN stage='gas_pending' THEN resume_stage ELSE stage END) IN ('reserved','swapping','minting')))) THEN
  RAISE EXCEPTION 'Your last TSD swap is still sending its first coins. Try again in a minute.';
 END IF;
 SELECT count(*) INTO _open FROM public.tsd_routes WHERE user_id=_user_id AND stage NOT IN ('done','refunded','kept_usdc','failed');
 IF _open>=5 THEN RAISE EXCEPTION 'You already have 5 TSD swaps on their way. Wait for one to finish.'; END IF;
 IF _amount_usd>_per_swap_max_usd THEN RAISE EXCEPTION 'This swap is over the $% per-swap limit.',_per_swap_max_usd; END IF;
 SELECT COALESCE(SUM(amount_usd),0) INTO _used FROM(
  SELECT amount_usd FROM public.swap_sends WHERE user_id=_user_id AND status<>'failed' AND created_at>now()-interval '24 hours'
  UNION ALL SELECT amount_usd FROM public.tsd_routes WHERE user_id=_user_id AND stage<>'failed' AND swap_send_id IS NULL AND created_at>now()-interval '24 hours')u;
 IF _used+_amount_usd>_daily_max_usd THEN RAISE EXCEPTION 'This swap would pass the $% daily limit ($% used in the last 24 hours).',_daily_max_usd,round(_used,2); END IF;
 INSERT INTO public.tsd_routes(user_id,link_id,direction,coin,coin_asset,amount_in,amount_usd,shown_usdc,shown_out,bridge_fee_bps,txc_address,evm_address,coin_address,protocol,parent_id,approval_origin,approval_id)
 VALUES(_user_id,_link_id,_direction,_coin,_coin_asset,_amount_in,_amount_usd,_shown_usdc,_shown_out,_bridge_fee_bps,_txc_address,_evm_address,_coin_address,_protocol,_parent_id,_origin,_approval) RETURNING id INTO _id;
 RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION public.reserve_ai_tsd_route(_move_id uuid,_args jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE m record; c record; rid uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('swap_send:'||(_args->>'_user_id')));
 SELECT id,user_id,route_id,check_id,plan_id,status,swap_coin,side,amount INTO m FROM public.ai_plan_moves WHERE id=_move_id FOR UPDATE;
 IF NOT FOUND OR m.user_id<>(_args->>'_user_id')::uuid THEN RAISE EXCEPTION 'Plan trade not found.'; END IF;
 IF m.route_id IS NOT NULL THEN RETURN m.route_id; END IF;
 SELECT id,user_id,plan_id,exec_status,exec_decided_at,exec_decided_via INTO c FROM public.ai_plan_checks WHERE id=m.check_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Plan day not found.'; END IF;
 PERFORM 1 FROM public.ai_plans WHERE id=m.plan_id AND user_id=m.user_id AND execute=true AND status='locked' FOR SHARE;
 IF NOT FOUND OR m.status<>'starting' OR c.exec_status NOT IN ('approved','running') OR c.exec_decided_at IS NULL OR c.exec_decided_via NOT IN ('site','telegram')
  OR c.user_id<>m.user_id OR c.plan_id<>m.plan_id THEN RAISE EXCEPTION 'This plan trade is no longer approved to start.'; END IF;
 IF _args->>'_coin'<>m.swap_coin OR _args->>'_direction'<>m.side OR (_args->>'_amount_in')::numeric<=0
  OR (_args->>'_amount_in')::numeric>m.amount OR _args->>'_parent_id' IS NOT NULL THEN RAISE EXCEPTION 'Plan trade terms do not match.'; END IF;
 rid:=public.reserve_tsd_route(m.user_id,(_args->>'_link_id')::uuid,m.side,m.swap_coin,_args->>'_coin_asset',(_args->>'_amount_in')::numeric,(_args->>'_amount_usd')::numeric,
  (_args->>'_shown_usdc')::numeric,(_args->>'_shown_out')::numeric,(_args->>'_bridge_fee_bps')::integer,_args->>'_txc_address',_args->>'_evm_address',_args->>'_coin_address',
  (_args->>'_per_swap_max_usd')::numeric,(_args->>'_daily_max_usd')::numeric,_args->>'_protocol',NULL);
 UPDATE public.tsd_routes SET approval_origin='ai',ai_move_id=m.id WHERE id=rid;
 UPDATE public.ai_plan_moves SET route_id=rid,status='running',updated_at=now() WHERE id=m.id;
 RETURN rid;
END $$;

REVOKE ALL ON FUNCTION public.tsd_route_approval_guard(),public.authorize_tsd_route(uuid,uuid),public.reserve_tsd_route(uuid,uuid,text,text,text,numeric,numeric,numeric,numeric,integer,text,text,text,numeric,numeric,text,uuid),public.reserve_ai_tsd_route(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.authorize_tsd_route(uuid,uuid),public.reserve_tsd_route(uuid,uuid,text,text,text,numeric,numeric,numeric,numeric,integer,text,text,text,numeric,numeric,text,uuid),public.reserve_ai_tsd_route(uuid,jsonb) TO service_role;
COMMENT ON COLUMN public.tsd_routes.approval_origin IS 'standalone = its own consumed approval; ai = explicitly approved plan day and linked move; dex/hype = exact consumed parent approval and immutable ancestry; legacy = monitor only, never new consent.';
COMMENT ON COLUMN public.tsd_routes.approved_fresh_out IS 'Changed price accepted by a separate consumed revision approval; original quoted terms remain immutable.';
