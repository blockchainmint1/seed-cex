CREATE TABLE public.class_meetings (
  class_slug text PRIMARY KEY CHECK (class_slug ~ '^[a-z0-9-]{1,60}$'),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  url text NOT NULL CHECK (url ~ '^https://([a-z0-9-]+\.)*zoom\.us/' AND length(url) <= 500),
  passcode text CHECK (passcode IS NULL OR length(passcode) <= 40),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.class_meetings TO service_role;
ALTER TABLE public.class_meetings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.class_meetings FROM anon, authenticated;

ALTER TABLE public.swap_sends ADD COLUMN approval_id uuid;
CREATE UNIQUE INDEX swap_sends_approval_unique ON public.swap_sends (approval_id) WHERE approval_id IS NOT NULL;

ALTER TABLE public.wrapped_chains ADD COLUMN token_out text CHECK (token_out IS NULL OR token_out ~ '^0x[0-9a-f]{40}$');
CREATE OR REPLACE FUNCTION public.wrapped_chains_token_out_lock()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $f$
BEGIN
  IF OLD.token_out IS NOT NULL AND NEW.token_out IS DISTINCT FROM OLD.token_out THEN
    RAISE EXCEPTION 'What was agreed for this swap can never change';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER wrapped_chains_token_out_lock BEFORE UPDATE ON public.wrapped_chains FOR EACH ROW EXECUTE FUNCTION public.wrapped_chains_token_out_lock();

CREATE OR REPLACE FUNCTION public.dex_swaps_wrapped_out_check()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $f$
BEGIN
  IF NEW.wrapped_chain_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.wrapped_chains w WHERE w.id = NEW.wrapped_chain_id
         AND (w.token_out IS NULL OR lower(NEW.token_out) <> w.token_out)
         AND NOT (w.token_out IS NULL AND w.created_at < '2026-12-03'::timestamptz)) THEN
    RAISE EXCEPTION 'This pool step does not buy the coin that was approved';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER dex_swaps_wrapped_out_check BEFORE INSERT OR UPDATE ON public.dex_swaps FOR EACH ROW EXECUTE FUNCTION public.dex_swaps_wrapped_out_check();