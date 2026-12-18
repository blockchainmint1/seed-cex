CREATE OR REPLACE FUNCTION public.p2p_mirror_terms_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $function$
BEGIN
 IF NEW.reserve_asset IS NOT NULL AND (NEW.asset<>'USDC' OR NEW.reserve_asset<>'TSD' OR NOT (COALESCE(NEW.reserve_amount,0)>0)) THEN RAISE EXCEPTION 'Invalid mirrored reservation'; END IF;
 IF TG_OP='UPDATE' AND OLD.conversion_route_id IS NOT NULL THEN
  IF NEW.conversion_route_id IS DISTINCT FROM OLD.conversion_route_id
   OR NEW.seller_id IS DISTINCT FROM OLD.seller_id OR NEW.buyer_id IS DISTINCT FROM OLD.buyer_id
   OR NEW.asset IS DISTINCT FROM OLD.asset OR NEW.crypto_amount IS DISTINCT FROM OLD.crypto_amount
   OR NEW.reserve_asset IS DISTINCT FROM OLD.reserve_asset OR NEW.reserve_amount IS DISTINCT FROM OLD.reserve_amount
   OR NEW.buyer_address IS DISTINCT FROM OLD.buyer_address THEN RAISE EXCEPTION 'Mirrored trade terms are immutable'; END IF;
 END IF;
 RETURN NEW;
END $function$;