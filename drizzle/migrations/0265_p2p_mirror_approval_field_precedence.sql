CREATE OR REPLACE FUNCTION public.p2p_mirror_approval_matches(t public.p2p_trades,a public.send_approvals) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $function$
 SELECT COALESCE(t.asset='USDC' AND t.reserve_asset='TSD' AND t.reserve_amount>0
  AND (a.meta->>'mirror_kind')='usdc_from_tsd'
  AND upper(a.meta->>'reserve_asset')='TSD'
  AND (a.meta->>'reserve_amount')::numeric=t.reserve_amount
  AND lower(a.meta->>'evm_address')=lower(a.from_address)
  AND a.leg='usdc' AND a.asset='USDC' AND a.amount=t.crypto_amount AND a.to_address=t.buyer_address
  AND a.from_address=t.buyer_address,false);
 -- The final source-address comparison is replaced below by the exact seller pocket check.
$function$;

CREATE OR REPLACE FUNCTION public.p2p_mirror_approval_matches(t public.p2p_trades,a public.send_approvals) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $function$
 SELECT COALESCE(t.asset='USDC' AND t.reserve_asset='TSD' AND t.reserve_amount>0
  AND (a.meta->>'mirror_kind')='usdc_from_tsd'
  AND upper(a.meta->>'reserve_asset')='TSD'
  AND (a.meta->>'reserve_amount')::numeric=t.reserve_amount
  AND lower(a.meta->>'evm_address')=lower(a.from_address)
  AND a.leg='usdc' AND a.asset='USDC' AND a.amount=t.crypto_amount AND a.to_address=t.buyer_address,false);
$function$;