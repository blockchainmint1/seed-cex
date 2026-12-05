ALTER TABLE public.wrapped_chains ADD COLUMN IF NOT EXISTS send_raw text;
ALTER TABLE public.wrapped_chains ADD COLUMN IF NOT EXISTS send_rebroadcast_at timestamptz;
CREATE OR REPLACE FUNCTION public.wrapped_chains_send_raw_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.send_raw IS NOT NULL AND NEW.send_raw IS DISTINCT FROM OLD.send_raw THEN
    RAISE EXCEPTION 'signed payment is write-once';
  END IF;
  IF NEW.send_raw IS NOT NULL AND NEW.send_txid IS NULL THEN
    RAISE EXCEPTION 'signed payment needs its payment id';
  END IF;
  IF OLD.send_raw IS NULL AND NEW.send_raw IS NOT NULL AND OLD.send_txid IS NOT NULL THEN
    RAISE EXCEPTION 'signed payment must be saved with its payment id';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS wrapped_chains_send_raw_guard ON public.wrapped_chains;
CREATE TRIGGER wrapped_chains_send_raw_guard BEFORE UPDATE ON public.wrapped_chains FOR EACH ROW EXECUTE FUNCTION public.wrapped_chains_send_raw_guard();