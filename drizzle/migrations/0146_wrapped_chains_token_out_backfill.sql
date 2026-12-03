UPDATE public.wrapped_chains SET token_out = CASE coin
  WHEN 'TXC' THEN '0x9fc65df3997073b8551ffd617154b5102facbb88'
  WHEN 'ISK' THEN '0xfb38867d064df981f159b886007f1273a346b0bb'
  WHEN 'ZCU' THEN '0x61b1f4d5db2436c089593828c26f21e25c4a9c9d' END
WHERE token_out IS NULL;
CREATE OR REPLACE FUNCTION public.dex_swaps_wrapped_out_check()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $f$
BEGIN
  IF NEW.wrapped_chain_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.wrapped_chains w WHERE w.id = NEW.wrapped_chain_id
         AND (w.token_out IS NULL OR lower(NEW.token_out) <> w.token_out)) THEN
    RAISE EXCEPTION 'This pool step does not buy the coin that was approved';
  END IF;
  RETURN NEW;
END $f$;