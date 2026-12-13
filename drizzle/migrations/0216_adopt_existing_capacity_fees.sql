INSERT INTO public.asset_capacity_holds(user_id,owner_kind,owner_id,phase,asset,source_address,amount,observed_balance)
 SELECT s.user_id,'swap_send',s.id,'adopted_fee','ETH.ETH',public.capacity_address(s.from_address),0.02,0 FROM public.swap_sends s
 WHERE s.status IN ('signing','sent','unknown') AND s.from_asset LIKE 'ETH.%' ON CONFLICT DO NOTHING;
INSERT INTO public.asset_capacity_holds(user_id,owner_kind,owner_id,phase,asset,source_address,amount,observed_balance)
 SELECT a.user_id,'escrow',e.id,'adopted_fee',CASE WHEN e.leg::text='usdc' THEN 'ETH.ETH' ELSE 'TXC' END,public.capacity_address(e.sent_from),CASE WHEN e.leg::text='usdc' THEN 0.02 ELSE 0.01 END,0
 FROM public.escrows e JOIN public.send_approvals a ON a.ref_id=e.trade_id AND a.leg=e.leg::text AND a.txid=e.release_txid
 WHERE e.release_txid IS NOT NULL AND e.confirmed_at IS NULL AND e.sent_from IS NOT NULL AND (e.leg::text IN ('txc','isk') OR (e.leg::text='usdc' AND e.sent_network='ethereum')) ON CONFLICT DO NOTHING;

DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.swap_sends s WHERE s.status IN ('signing','sent','unknown') AND s.from_asset NOT LIKE 'ETH.%') THEN RAISE EXCEPTION 'Unresolved non-Ethereum swap needs explicit fee adoption'; END IF;
 IF EXISTS(SELECT 1 FROM public.escrows e WHERE e.release_txid IS NOT NULL AND e.confirmed_at IS NULL AND e.sent_from IS NOT NULL AND NOT (e.leg::text IN ('txc','isk') OR (e.leg::text='usdc' AND e.sent_network='ethereum'))) THEN RAISE EXCEPTION 'Unresolved escrow needs explicit fee adoption'; END IF;
 IF EXISTS(SELECT 1 FROM public.pocket_withdrawals WHERE status IN ('held','signing','sent','unknown','approving')) THEN RAISE EXCEPTION 'Unresolved withdrawal needs explicit adoption'; END IF;
 IF EXISTS(SELECT 1 FROM public.dex_swaps WHERE status NOT IN ('done','failed','declined','expired','cancelled','kept_usdc','kept_mid')) THEN RAISE EXCEPTION 'Unresolved pool swap needs explicit adoption'; END IF;
 IF EXISTS(SELECT 1 FROM public.relay_swaps WHERE status NOT IN ('done','refunded','failed','declined','expired','cancelled')) THEN RAISE EXCEPTION 'Unresolved Relay swap needs explicit adoption'; END IF;
 IF EXISTS(SELECT 1 FROM public.ton_swaps WHERE status NOT IN ('done','refunded','failed','declined','expired','cancelled')) THEN RAISE EXCEPTION 'Unresolved TON swap needs explicit adoption'; END IF;
 IF EXISTS(SELECT 1 FROM public.wrapped_chains WHERE status NOT IN ('done','failed','kept_mid','declined','expired','cancelled')) THEN RAISE EXCEPTION 'Unresolved wrapped route needs explicit adoption'; END IF;
 IF EXISTS(SELECT 1 FROM public.wrap_orders WHERE status NOT IN ('complete','failed')) THEN RAISE EXCEPTION 'Unresolved issuer order needs explicit adoption'; END IF;
END $$;