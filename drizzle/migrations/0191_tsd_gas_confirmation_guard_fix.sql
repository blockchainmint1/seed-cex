-- Only the first confirmation write needs an existing gas hash; later swap steps retain the historical timestamp.
CREATE OR REPLACE FUNCTION public.tsd_gas_confirmation_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF OLD.gas_confirmed_at IS NOT NULL AND NEW.gas_confirmed_at IS DISTINCT FROM OLD.gas_confirmed_at THEN
  RAISE EXCEPTION 'Confirmed gas evidence cannot change';
 END IF;
 IF NEW.gas_confirmed_at IS DISTINCT FROM OLD.gas_confirmed_at AND NEW.gas_confirmed_at IS NOT NULL
  AND OLD.gas_txid IS NULL AND NEW.gas_txid IS NULL THEN
  RAISE EXCEPTION 'Gas confirmation needs a recorded transaction';
 END IF;
 RETURN NEW;
END $$;
