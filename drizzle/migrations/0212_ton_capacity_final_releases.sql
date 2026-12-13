CREATE FUNCTION public.ton_swap_capacity_release() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.status IN ('done','refunded','declined','expired','cancelled') OR (NEW.status='failed' AND NEW.txid IS NULL) THEN PERFORM public.release_asset_capacity('ton_swap',NEW.id,'TON swap final outcome'); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ton_swap_capacity_release AFTER UPDATE OF status ON public.ton_swaps FOR EACH ROW EXECUTE FUNCTION public.ton_swap_capacity_release();
REVOKE ALL ON FUNCTION public.ton_swap_capacity_release() FROM PUBLIC,anon,authenticated;