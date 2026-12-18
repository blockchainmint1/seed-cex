-- Audit MR4 + MR1 (Dec 18, 2026). Feature stays closed (P2P_MIRROR_OPEN=false).
-- MR4: a mirrored sale's reserve asset and amount never change after insert.
-- MR1: one supervised way out when TSD Bridge refunds a started conversion: an admin, after the
--      server has confirmed the refund on-chain, may start a fresh conversion under the same used approval.

CREATE TABLE public.p2p_mirror_retries(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 trade_id uuid NOT NULL,
 old_route_id uuid NOT NULL UNIQUE,
 new_route_id uuid NOT NULL UNIQUE,
 admin_id uuid NOT NULL,
 refund_txid text NOT NULL CHECK (refund_txid ~ '^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.p2p_mirror_retries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.p2p_mirror_retries FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.p2p_mirror_retries TO service_role;
COMMENT ON TABLE public.p2p_mirror_retries IS 'Permanent record of each supervised replacement of a refunded mirror conversion. Written only by retry_p2p_mirror_route.';

CREATE OR REPLACE FUNCTION public.p2p_mirror_terms_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $function$
BEGIN
 IF NEW.reserve_asset IS NOT NULL AND (NEW.asset<>'USDC' OR NEW.reserve_asset<>'TSD' OR NOT (COALESCE(NEW.reserve_amount,0)>0)) THEN RAISE EXCEPTION 'Invalid mirrored reservation'; END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.reserve_asset IS DISTINCT FROM OLD.reserve_asset OR NEW.reserve_amount IS DISTINCT FROM OLD.reserve_amount THEN
   RAISE EXCEPTION 'Mirrored reservation terms are immutable';
  END IF;
  IF OLD.conversion_route_id IS NOT NULL THEN
   IF NEW.seller_id IS DISTINCT FROM OLD.seller_id OR NEW.buyer_id IS DISTINCT FROM OLD.buyer_id
    OR NEW.asset IS DISTINCT FROM OLD.asset OR NEW.crypto_amount IS DISTINCT FROM OLD.crypto_amount
    OR NEW.buyer_address IS DISTINCT FROM OLD.buyer_address THEN RAISE EXCEPTION 'Mirrored trade terms are immutable'; END IF;
   IF NEW.conversion_route_id IS DISTINCT FROM OLD.conversion_route_id AND (NEW.conversion_route_id IS NULL OR NOT EXISTS(
     SELECT 1 FROM public.p2p_mirror_retries x
     WHERE x.trade_id=OLD.id AND x.old_route_id=OLD.conversion_route_id AND x.new_route_id=NEW.conversion_route_id
    )) THEN RAISE EXCEPTION 'Mirrored trade terms are immutable'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.p2p_mirror_terms_guard() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.retry_p2p_mirror_route(
 _trade uuid,_approval uuid,_admin uuid,_refund_txid text,_amount_in numeric,_shown_out numeric,_bridge_fee_bps integer,_fee_txc numeric,_capacity jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $function$
DECLARE
 t public.p2p_trades; a public.send_approvals; old public.tsd_routes; rid uuid;
BEGIN
 IF NOT (COALESCE(_amount_in,0)>0) OR NOT (COALESCE(_shown_out,0)>0) OR _bridge_fee_bps<0 OR _bridge_fee_bps>100 OR NOT (COALESCE(_fee_txc,0)>0)
  OR jsonb_typeof(_capacity) IS DISTINCT FROM 'array' OR _refund_txid IS NULL OR _refund_txid !~ '^[0-9a-f]{64}$' THEN
  RAISE EXCEPTION 'Invalid mirrored conversion terms';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public.user_roles r JOIN public.profiles p ON p.id=r.user_id WHERE r.user_id=_admin AND r.role='admin' AND p.closed_at IS NULL) THEN
  RAISE EXCEPTION 'Only a Seeds admin can restart a refunded mirrored conversion';
 END IF;
 SELECT * INTO t FROM public.p2p_trades WHERE id=_trade FOR UPDATE;
 IF NOT FOUND OR t.asset<>'USDC' OR t.reserve_asset IS DISTINCT FROM 'TSD' OR t.status NOT IN ('open','paid','disputed') OR t.conversion_route_id IS NULL THEN
  RAISE EXCEPTION 'This mirrored trade has no conversion to restart';
 END IF;
 IF _admin=t.seller_id OR _admin=t.buyer_id THEN RAISE EXCEPTION 'An admin cannot restart a conversion in their own trade'; END IF;
 IF _amount_in>t.reserve_amount OR _shown_out<>t.crypto_amount THEN RAISE EXCEPTION 'The conversion exceeds the approved TSD cushion or changes the USDC payout'; END IF;
 SELECT * INTO a FROM public.send_approvals WHERE id=_approval FOR UPDATE;
 IF NOT FOUND OR a.status<>'used' OR a.used_at IS NULL OR NOT public.p2p_mirror_approval_matches(t,a) THEN RAISE EXCEPTION 'The mirrored sale has no matching consumed owner approval'; END IF;
 IF a.txid IS NOT NULL OR EXISTS (SELECT 1 FROM public.p2p_mirror_payments p WHERE p.trade_id=t.id) THEN
  RAISE EXCEPTION 'A buyer payment is already recorded for this sale; the conversion cannot be restarted';
 END IF;
 SELECT * INTO old FROM public.tsd_routes WHERE id=t.conversion_route_id FOR UPDATE;
 IF NOT FOUND OR old.parent_id IS DISTINCT FROM t.id OR old.approval_origin<>'p2p_mirror' OR old.approval_id IS DISTINCT FROM a.id
  OR old.stage<>'bridging' OR old.tsd_txid IS NULL OR old.usdc_txid IS NOT NULL OR old.swap_send_id IS NOT NULL
  OR old.bridge_out_txid IS DISTINCT FROM _refund_txid OR old.tsd_txid=_refund_txid THEN
  RAISE EXCEPTION 'The current conversion is not a recorded bridge refund; nothing was restarted';
 END IF;
 INSERT INTO public.tsd_routes(
  user_id,link_id,direction,coin,coin_asset,amount_in,amount_usd,shown_usdc,shown_out,bridge_fee_bps,
  txc_address,evm_address,coin_address,protocol,parent_id,approval_origin,approval_id,fee_eth_hold,fee_txc_hold,fee_hold_initialized_at,stage
 ) VALUES(
  t.seller_id,a.link_id,'buy','USDC','ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48',_amount_in,_amount_in,_shown_out,_shown_out,_bridge_fee_bps,
  a.meta->>'txc_address',a.from_address,a.from_address,'thorchain',t.id,'p2p_mirror',a.id,0,_fee_txc,transaction_timestamp(),'reserved'
 ) RETURNING id INTO rid;
 UPDATE public.tsd_routes SET stage='refunded', error='TSD Bridge refunded this conversion. Seeds confirmed the refund and an admin started a fresh conversion for the same sale.' WHERE id=old.id;
 INSERT INTO public.p2p_mirror_retries(trade_id,old_route_id,new_route_id,admin_id,refund_txid) VALUES(t.id,old.id,rid,_admin,_refund_txid);
 UPDATE public.p2p_trades SET conversion_route_id=rid WHERE id=t.id;
 PERFORM public.acquire_asset_capacity(t.seller_id,'tsd_route',rid,_capacity);
 RETURN rid;
END $function$;
REVOKE ALL ON FUNCTION public.retry_p2p_mirror_route(uuid,uuid,uuid,text,numeric,numeric,integer,numeric,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.retry_p2p_mirror_route(uuid,uuid,uuid,text,numeric,numeric,integer,numeric,jsonb) TO service_role;
