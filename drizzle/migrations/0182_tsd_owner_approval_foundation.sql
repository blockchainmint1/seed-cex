ALTER TABLE public.tsd_routes ADD COLUMN approval_id uuid REFERENCES public.send_approvals(id), ADD COLUMN authorized_at timestamptz, ADD COLUMN approval_origin text NOT NULL DEFAULT 'legacy', ADD COLUMN ai_move_id uuid REFERENCES public.ai_plan_moves(id);
ALTER TABLE public.tsd_routes ALTER COLUMN approval_origin SET DEFAULT 'standalone';
CREATE UNIQUE INDEX tsd_routes_approval_once ON public.tsd_routes(approval_id) WHERE approval_id IS NOT NULL;
CREATE INDEX tsd_routes_ai_move_idx ON public.tsd_routes(ai_move_id) WHERE ai_move_id IS NOT NULL;

CREATE FUNCTION public.tsd_approval_terms(r public.tsd_routes) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=public AS $$
 SELECT jsonb_build_object('route_kind','tsd_route','direction',r.direction,'coin',r.coin,'coin_asset',r.coin_asset,'amount_in',r.amount_in,'shown_usdc',r.shown_usdc,'shown_out',r.shown_out,'bridge_fee_bps',r.bridge_fee_bps,'txc_address',r.txc_address,'evm_address',r.evm_address,'coin_address',r.coin_address)
$$;
CREATE FUNCTION public.tsd_approval_matches(r public.tsd_routes, a public.send_approvals) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public AS $$
 SELECT COALESCE(r.approval_origin='standalone' AND r.parent_id IS NULL AND r.ai_move_id IS NULL
  AND a.id=r.approval_id AND a.user_id=r.user_id AND a.link_id=r.link_id AND a.purpose='swap_out' AND a.ref_id=r.id
  AND a.leg='tsd_route:'||r.direction AND a.asset=CASE WHEN r.direction='buy' THEN 'TSD' ELSE r.coin END
  AND a.amount=r.amount_in AND a.from_address=CASE WHEN r.direction='buy' THEN r.txc_address ELSE r.coin_address END
  AND a.to_address=CASE WHEN r.direction='buy' THEN r.coin_address ELSE r.txc_address END
  AND a.meta @> public.tsd_approval_terms(r)
  AND (a.needs_pin OR a.needs_tap) AND (NOT a.needs_pin OR a.pin_verified_at IS NOT NULL)
  AND (NOT a.needs_tap OR a.tap_verified_at IS NOT NULL) AND a.error IS NULL, false)
$$;
CREATE FUNCTION public.tsd_route_authorized(_id uuid, _user_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM public.tsd_routes r JOIN public.send_approvals a ON a.id=r.approval_id
 WHERE r.id=_id AND r.user_id=_user_id AND r.authorized_at IS NOT NULL AND a.status='used' AND a.used_at IS NOT NULL
 AND public.tsd_approval_matches(r,a))
$$;
REVOKE ALL ON FUNCTION public.tsd_approval_terms(public.tsd_routes), public.tsd_approval_matches(public.tsd_routes,public.send_approvals), public.tsd_route_authorized(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.tsd_approval_terms(public.tsd_routes), public.tsd_approval_matches(public.tsd_routes,public.send_approvals), public.tsd_route_authorized(uuid,uuid) TO service_role;

CREATE FUNCTION public.tsd_route_approval_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE a public.send_approvals;
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.approval_origin<>'standalone' OR NEW.stage<>'reserved' OR NEW.approval_id IS NOT NULL OR NEW.authorized_at IS NOT NULL
    OR NEW.tsd_txid IS NOT NULL OR NEW.usdc_txid IS NOT NULL OR NEW.swap_send_id IS NOT NULL OR NEW.gas_txid IS NOT NULL THEN
   RAISE EXCEPTION 'New TSD routes must wait for owner approval';
  END IF;
 ELSE
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.link_id IS DISTINCT FROM OLD.link_id
   OR public.tsd_approval_terms(NEW) IS DISTINCT FROM public.tsd_approval_terms(OLD)
   OR NEW.approval_origin IS DISTINCT FROM OLD.approval_origin OR NEW.parent_id IS DISTINCT FROM OLD.parent_id
   OR NEW.ai_move_id IS DISTINCT FROM OLD.ai_move_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
   RAISE EXCEPTION 'TSD approval terms and provenance cannot change';
  END IF;
  IF OLD.approval_id IS NOT NULL AND NEW.approval_id IS DISTINCT FROM OLD.approval_id THEN RAISE EXCEPTION 'TSD approval cannot be replaced'; END IF;
  IF OLD.authorized_at IS NOT NULL AND NEW.authorized_at IS DISTINCT FROM OLD.authorized_at THEN RAISE EXCEPTION 'TSD authorization cannot change'; END IF;
  IF OLD.tsd_txid IS NOT NULL AND NEW.tsd_txid IS DISTINCT FROM OLD.tsd_txid THEN RAISE EXCEPTION 'TSD send evidence cannot change'; END IF;
  IF OLD.usdc_txid IS NOT NULL AND NEW.usdc_txid IS DISTINCT FROM OLD.usdc_txid THEN RAISE EXCEPTION 'USDC send evidence cannot change'; END IF;
  IF OLD.swap_send_id IS NOT NULL AND NEW.swap_send_id IS DISTINCT FROM OLD.swap_send_id THEN RAISE EXCEPTION 'TSD child evidence cannot change'; END IF;
 END IF;
 IF NEW.authorized_at IS NOT NULL OR (TG_OP='UPDATE' AND (
   (NEW.stage IS DISTINCT FROM OLD.stage AND NEW.stage IN ('sending_tsd','swapping','minting','gas_pending'))
   OR (NEW.tsd_txid IS DISTINCT FROM OLD.tsd_txid) OR (NEW.usdc_txid IS DISTINCT FROM OLD.usdc_txid)
   OR (NEW.swap_send_id IS DISTINCT FROM OLD.swap_send_id) OR (NEW.gas_txid IS DISTINCT FROM OLD.gas_txid))) THEN
  SELECT * INTO a FROM public.send_approvals WHERE id=NEW.approval_id;
  IF NEW.authorized_at IS NULL OR a.status IS DISTINCT FROM 'used' OR a.used_at IS NULL OR NOT public.tsd_approval_matches(NEW,a) THEN
   RAISE EXCEPTION 'This TSD route has no matching consumed owner approval';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tsd_route_approval_guard BEFORE INSERT OR UPDATE ON public.tsd_routes FOR EACH ROW EXECUTE FUNCTION public.tsd_route_approval_guard();
REVOKE ALL ON FUNCTION public.tsd_route_approval_guard() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.authorize_tsd_route(_id uuid, _user_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.tsd_routes; a public.send_approvals;
BEGIN
 SELECT * INTO r FROM public.tsd_routes WHERE id=_id AND user_id=_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TSD route not found'; END IF;
 IF r.authorized_at IS NOT NULL THEN
  IF NOT public.tsd_route_authorized(_id,_user_id) THEN RAISE EXCEPTION 'TSD authorization evidence is invalid'; END IF;
  RETURN true;
 END IF;
 IF r.stage<>'reserved' OR r.tsd_txid IS NOT NULL OR r.usdc_txid IS NOT NULL OR r.swap_send_id IS NOT NULL THEN RETURN false; END IF;
 SELECT * INTO a FROM public.send_approvals WHERE id=r.approval_id FOR UPDATE;
 IF NOT FOUND OR a.status<>'approved' OR a.expires_at<=now() OR NOT public.tsd_approval_matches(r,a) THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.hme_links WHERE id=r.link_id AND user_id=r.user_id AND status='active') THEN RETURN false; END IF;
 UPDATE public.send_approvals SET status='used',used_at=now() WHERE id=a.id;
 UPDATE public.tsd_routes SET authorized_at=now(),updated_at=now() WHERE id=r.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.authorize_tsd_route(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.authorize_tsd_route(uuid,uuid) TO service_role;

CREATE FUNCTION public.tsd_approval_meta_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF OLD.meta->>'route_kind'='tsd_route' AND NEW.meta IS DISTINCT FROM OLD.meta THEN RAISE EXCEPTION 'TSD approved metadata cannot change'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tsd_approval_meta_guard BEFORE UPDATE ON public.send_approvals FOR EACH ROW EXECUTE FUNCTION public.tsd_approval_meta_guard();
REVOKE ALL ON FUNCTION public.tsd_approval_meta_guard() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.swap_send_parent_live(_user_id uuid,_route_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT EXISTS(SELECT 1 FROM public.hype_chains WHERE id=_route_id AND user_id=_user_id AND approval_id IS NOT NULL AND status IN ('approved','mid'))
 OR EXISTS(SELECT 1 FROM public.two_step_swaps WHERE id=_route_id AND user_id=_user_id AND approval_id IS NOT NULL AND status IN ('approved','leg1','mid','leg2'))
 OR EXISTS(SELECT 1 FROM public.tsd_routes WHERE id=_route_id AND user_id=_user_id AND stage NOT IN ('done','refunded','kept_usdc','failed') AND public.tsd_route_authorized(id,user_id))
 OR EXISTS(SELECT 1 FROM public.wrapped_chains WHERE id=_route_id AND user_id=_user_id AND approval_id IS NOT NULL AND status='approved' AND pre_coin IS NOT NULL AND pre_send_id IS NULL AND eth_baseline_wei IS NOT NULL AND leg1_amount IS NULL)
$$;
COMMENT ON COLUMN public.tsd_routes.approval_origin IS 'Legacy means historical provenance not classified; it is never owner consent. Compound/AI authorization remains blocked pending TP1 review.';