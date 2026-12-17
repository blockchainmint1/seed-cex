CREATE TABLE public.seeds_coin_waitlist (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 email text NOT NULL UNIQUE CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
 consent_text text NOT NULL CHECK (consent_text = 'Email me about SEEDS coin pre-orders. This is not an order or payment.'),
 source text NOT NULL DEFAULT 'homepage' CHECK (source = 'homepage'),
 created_at timestamptz NOT NULL DEFAULT now(),
 unsubscribed_at timestamptz
);
GRANT ALL ON public.seeds_coin_waitlist TO service_role;
REVOKE ALL ON public.seeds_coin_waitlist FROM anon, authenticated;
ALTER TABLE public.seeds_coin_waitlist ENABLE ROW LEVEL SECURITY;
CREATE INDEX seeds_coin_waitlist_created_idx ON public.seeds_coin_waitlist (created_at DESC, id DESC);
CREATE INDEX seeds_coin_waitlist_active_idx ON public.seeds_coin_waitlist (email) WHERE unsubscribed_at IS NULL;
CREATE FUNCTION public.join_seeds_coin_waitlist(_email text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
 IF _email IS NULL OR _email <> lower(btrim(_email)) OR length(_email) > 254 OR _email !~ '^[^@[:space:],;<>]+@[^@[:space:],;<>]+\.[^@[:space:],;<>]+$' THEN
  RAISE EXCEPTION 'Invalid email';
 END IF;
 INSERT INTO public.seeds_coin_waitlist(email, consent_text) VALUES (_email, 'Email me about SEEDS coin pre-orders. This is not an order or payment.') ON CONFLICT (email) DO NOTHING;
END;
$$;
REVOKE ALL ON FUNCTION public.join_seeds_coin_waitlist(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.join_seeds_coin_waitlist(text) TO service_role;