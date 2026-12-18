CREATE OR REPLACE FUNCTION public.p2p_mirror_approval_matches(t public.p2p_trades,a public.send_approvals) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=public AS $function$
 SELECT COALESCE(t.asset='USDC' AND t.reserve_asset='TSD' AND t.reserve_amount>0
  AND a.user_id=t.seller_id AND a.purpose='p2p_release' AND a.ref_id=t.id
  AND a.leg='usdc' AND a.asset='USDC' AND a.amount=t.crypto_amount AND a.to_address=t.buyer_address
  AND (a.meta->>'mirror_kind')='usdc_from_tsd' AND (a.meta->>'reserve_asset')='TSD'
  AND (a.meta->>'reserve_amount')::numeric=t.reserve_amount
  AND (a.meta->>'txc_address') IS NOT NULL
  AND lower(a.meta->>'evm_address')=lower(a.from_address)
  AND (a.needs_pin OR a.needs_tap)
  AND (NOT a.needs_pin OR a.pin_verified_at IS NOT NULL)
  AND (NOT a.needs_tap OR a.tap_verified_at IS NOT NULL),false)
$function$;
REVOKE ALL ON FUNCTION public.p2p_mirror_approval_matches(public.p2p_trades,public.send_approvals) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.p2p_mirror_approval_matches(public.p2p_trades,public.send_approvals) TO service_role;