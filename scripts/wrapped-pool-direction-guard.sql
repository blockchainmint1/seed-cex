-- Wrapped buys and sells have different approved pool directions; bind each to its own parent terms.
CREATE OR REPLACE FUNCTION public.dex_swaps_wrapped_out_check() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF NEW.wrapped_chain_id IS NOT NULL AND EXISTS(
  SELECT 1 FROM public.wrapped_chains w WHERE w.id=NEW.wrapped_chain_id AND (
   (w.direction='buy' AND (w.token_out IS NULL OR lower(NEW.token_out)<>w.token_out))
   OR (w.direction='sell' AND (NEW.tsd_side IS DISTINCT FROM 'sell' OR lower(NEW.token_in)<>lower(w.token_in) OR NEW.tsd_address IS DISTINCT FROM w.tsd_address))
  )) THEN
  RAISE EXCEPTION 'This pool step does not match the wrapped coin and direction that were approved';
 END IF;
 RETURN NEW;
END $$;
