CREATE OR REPLACE FUNCTION public.dex_capacity_release() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.status IN ('done','declined','expired','cancelled','kept_usdc','kept_mid') OR (NEW.status='failed' AND NEW.swap_txid IS NULL AND NEW.approve_txid IS NULL AND NEW.reset_txid IS NULL) THEN PERFORM public.release_asset_capacity('dex_swap',NEW.id,'pool final outcome'); END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.wrapped_capacity_release() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.status IN ('done','kept_mid','declined','expired','cancelled') OR (NEW.status='failed' AND NEW.send_txid IS NULL) THEN
  PERFORM public.release_asset_capacity('wrapped_chain',NEW.id,'wrapped route final outcome');
  PERFORM public.release_asset_capacity('wrapped_sell',NEW.id,'wrapped sale final outcome');
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER wrapped_capacity_release AFTER UPDATE OF status ON public.wrapped_chains FOR EACH ROW EXECUTE FUNCTION public.wrapped_capacity_release();

CREATE FUNCTION public.wrap_order_capacity_release() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.status='complete' OR (NEW.status='failed' AND NEW.deposit_txid IS NULL) THEN PERFORM public.release_asset_capacity('wrap_order',NEW.id,'issuer order final outcome'); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER wrap_order_capacity_release AFTER UPDATE OF status ON public.wrap_orders FOR EACH ROW EXECUTE FUNCTION public.wrap_order_capacity_release();

CREATE FUNCTION public.loan_capacity_release() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.status='closed' THEN PERFORM public.release_asset_capacity('loan',NEW.id,'loan closed'); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER loan_capacity_release AFTER UPDATE OF status ON public.loans FOR EACH ROW EXECUTE FUNCTION public.loan_capacity_release();

REVOKE ALL ON FUNCTION public.dex_capacity_release(),public.wrapped_capacity_release(),public.wrap_order_capacity_release(),public.loan_capacity_release() FROM PUBLIC,anon,authenticated;