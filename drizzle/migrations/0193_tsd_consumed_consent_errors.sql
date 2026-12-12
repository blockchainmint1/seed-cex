-- TA1: operational errors must not erase already-consumed owner consent.
-- Errors still refuse an approval before consumption; terms and factors remain mandatory.

CREATE OR REPLACE FUNCTION public.tsd_approval_matches(r public.tsd_routes, a public.send_approvals) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public AS $$
 SELECT COALESCE(r.approval_origin='standalone' AND r.parent_id IS NULL AND r.ai_move_id IS NULL
  AND a.id=r.approval_id AND a.user_id=r.user_id AND a.link_id=r.link_id AND a.purpose='swap_out' AND a.ref_id=r.id
  AND a.leg='tsd_route:'||r.direction AND a.asset=CASE WHEN r.direction='buy' THEN 'TSD' ELSE r.coin END
  AND a.amount=r.amount_in AND a.from_address=CASE WHEN r.direction='buy' THEN r.txc_address ELSE r.coin_address END
  AND a.to_address=CASE WHEN r.direction='buy' THEN r.coin_address ELSE r.txc_address END
  AND a.meta @> public.tsd_approval_terms(r)
  AND (a.needs_pin OR a.needs_tap) AND (NOT a.needs_pin OR a.pin_verified_at IS NOT NULL)
  AND (NOT a.needs_tap OR a.tap_verified_at IS NOT NULL) AND (a.error IS NULL OR (a.status='used' AND a.used_at IS NOT NULL)), false)
$$;

CREATE OR REPLACE FUNCTION public.tsd_revision_matches(r public.tsd_routes,a public.send_approvals) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public AS $$
 SELECT COALESCE(r.approved_fresh_out IS NOT NULL AND r.approval_origin<>'legacy'
  AND a.id=r.revision_approval_id AND a.user_id=r.user_id AND a.link_id=r.link_id
  AND a.purpose='swap_out' AND a.ref_id=r.id AND a.leg='tsd_route:revision'
  AND a.asset=CASE WHEN r.direction='buy' THEN 'USDC' ELSE r.coin END
  AND a.amount=CASE WHEN r.direction='buy' THEN r.usdc_amount ELSE r.amount_in END
  AND a.from_address=CASE WHEN r.direction='buy' THEN r.evm_address ELSE r.coin_address END
  AND a.to_address=CASE WHEN r.direction='buy' THEN r.coin_address ELSE r.evm_address END
  AND a.meta @> public.tsd_revision_terms(r)
  AND (a.needs_pin OR a.needs_tap) AND (NOT a.needs_pin OR a.pin_verified_at IS NOT NULL)
  AND (NOT a.needs_tap OR a.tap_verified_at IS NOT NULL) AND (a.error IS NULL OR (a.status='used' AND a.used_at IS NOT NULL)),false)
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
   AND c.exec_decided_at IS NOT NULL AND c.exec_decided_via IN ('site','telegram')
   AND r.parent_id IS NULL AND r.approval_id IS NULL)
 WHEN 'dex' THEN EXISTS(
  SELECT 1 FROM public.dex_swaps d
  LEFT JOIN public.send_approvals a ON a.id=d.approval_id
  LEFT JOIN public.wrapped_chains w ON w.id=d.wrapped_chain_id
  LEFT JOIN public.send_approvals wa ON wa.id=w.approval_id
  WHERE d.id=r.parent_id AND d.user_id=r.user_id AND d.link_id=r.link_id AND d.tsd_side=r.direction
   AND r.coin='USDC' AND r.coin_asset='ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48'
   AND lower(d.from_address)=lower(r.evm_address) AND d.tsd_address=r.txc_address AND r.coin_address=r.evm_address
   AND d.bridge_fee_bps=r.bridge_fee_bps
   AND ((r.direction='buy' AND d.amount_in=r.amount_in AND d.shown_leg_in_units IS NOT NULL
         AND r.shown_usdc=(d.shown_leg_in_units::numeric/1000000) AND d.status IN ('approved','bridging'))
     OR (r.direction='sell' AND d.swap_txid IS NOT NULL AND d.received_units IS NOT NULL
         AND r.amount_in=(d.received_units::numeric/1000000) AND d.status='minting'))
   AND ((a.id IS NOT NULL AND a.status='used' AND a.used_at IS NOT NULL AND a.purpose='dex_swap' AND a.ref_id=d.id
         AND a.user_id=r.user_id AND a.link_id=r.link_id AND a.amount=d.amount_in
         AND (NOT a.needs_pin OR a.pin_verified_at IS NOT NULL) AND (NOT a.needs_tap OR a.tap_verified_at IS NOT NULL))
     OR (w.id IS NOT NULL AND w.user_id=r.user_id AND w.link_id=r.link_id AND w.direction='buy' AND w.token_in='tsd'
         AND lower(w.pocket)=lower(d.from_address) AND w.amount_in=d.amount_in
         AND w.token_out IS NOT NULL AND lower(w.token_out)=lower(d.token_out) AND w.status IN ('approved','leg1')
         AND wa.status='used' AND wa.used_at IS NOT NULL AND wa.purpose='wrapped_chain' AND wa.ref_id=w.id
         AND wa.user_id=r.user_id AND wa.link_id=r.link_id AND wa.amount=w.amount_in AND wa.from_address=d.tsd_address AND wa.to_address=w.txc_address
         AND (NOT wa.needs_pin OR wa.pin_verified_at IS NOT NULL) AND (NOT wa.needs_tap OR wa.tap_verified_at IS NOT NULL))
     OR (w.id IS NOT NULL AND w.user_id=r.user_id AND w.link_id=r.link_id AND w.direction='sell'
         AND lower(w.pocket)=lower(d.from_address) AND w.tsd_address=r.txc_address AND lower(w.token_in)=lower(d.token_in) AND w.amount_in=d.amount_in
         AND w.status IN ('approved','leg1') AND wa.status='used' AND wa.used_at IS NOT NULL AND wa.purpose='wrapped_chain' AND wa.ref_id=w.id
         AND wa.user_id=r.user_id AND wa.link_id=r.link_id AND wa.amount=w.amount_in AND wa.from_address=w.txc_address AND wa.to_address=w.tsd_address
         AND (NOT wa.needs_pin OR wa.pin_verified_at IS NOT NULL) AND (NOT wa.needs_tap OR wa.tap_verified_at IS NOT NULL))))
 WHEN 'hype' THEN EXISTS(
  SELECT 1 FROM public.hype_chains h JOIN public.send_approvals a ON a.id=h.approval_id
  WHERE h.id=r.parent_id AND h.user_id=r.user_id AND h.link_id=r.link_id AND h.via='tsd' AND r.coin='ETH'
   AND lower(h.pocket)=lower(r.evm_address)
   AND ((r.direction='buy' AND h.direction IN ('to_hype','to_ton','to_ton_usdt') AND h.amount_in=r.amount_in AND r.shown_out>0 AND r.shown_out>=h.shown_mid*0.99)
     OR (r.direction='sell' AND h.direction='from_hype' AND h.mid_handed IS NOT NULL AND h.mid_handed=r.amount_in))
   AND a.status='used' AND a.used_at IS NOT NULL AND a.purpose='hype_chain' AND a.ref_id=h.id
   AND a.user_id=r.user_id AND a.link_id=r.link_id AND a.amount=h.amount_in
   AND (NOT a.needs_pin OR a.pin_verified_at IS NOT NULL) AND (NOT a.needs_tap OR a.tap_verified_at IS NOT NULL))
 ELSE false END
$$;
