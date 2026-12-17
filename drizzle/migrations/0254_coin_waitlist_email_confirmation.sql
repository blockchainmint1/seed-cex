ALTER TABLE public.seeds_coin_waitlist ADD COLUMN confirmed_at timestamptz, ADD COLUMN confirmation_hash text CHECK (confirmation_hash IS NULL OR confirmation_hash ~ '^[0-9a-f]{64}$'), ADD COLUMN confirmation_expires_at timestamptz, ADD COLUMN confirmation_requested_at timestamptz;
CREATE UNIQUE INDEX seeds_coin_confirmation_hash_idx ON public.seeds_coin_waitlist(confirmation_hash) WHERE confirmation_hash IS NOT NULL;
CREATE FUNCTION public.claim_coin_confirmation(_email text, _hash text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.seeds_coin_waitlist%ROWTYPE;
BEGIN
 IF _hash IS NULL OR _hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Invalid confirmation'; END IF;
 PERFORM public.join_seeds_coin_waitlist(_email);
 SELECT * INTO r FROM public.seeds_coin_waitlist WHERE email=_email FOR UPDATE;
 IF r.unsubscribed_at IS NOT NULL OR r.confirmed_at IS NOT NULL OR r.confirmation_requested_at > now()-interval '24 hours' THEN RETURN NULL; END IF;
 UPDATE public.seeds_coin_waitlist SET confirmation_hash=_hash, confirmation_expires_at=now()+interval '48 hours', confirmation_requested_at=now() WHERE id=r.id;
 RETURN r.id;
END; $$;
CREATE FUNCTION public.confirm_coin_waitlist(_hash text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
 IF _hash IS NULL OR _hash !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
 UPDATE public.seeds_coin_waitlist SET confirmed_at=now(), confirmation_hash=NULL, confirmation_expires_at=NULL WHERE confirmation_hash=_hash AND confirmation_expires_at>now() AND confirmed_at IS NULL AND unsubscribed_at IS NULL;
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n=1;
END; $$;
REVOKE ALL ON FUNCTION public.claim_coin_confirmation(text,text), public.confirm_coin_waitlist(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_coin_confirmation(text,text), public.confirm_coin_waitlist(text) TO service_role;
CREATE INDEX seeds_coin_confirmed_active_idx ON public.seeds_coin_waitlist(email) WHERE confirmed_at IS NOT NULL AND unsubscribed_at IS NULL;
COMMENT ON COLUMN public.seeds_coin_waitlist.confirmed_at IS 'Required before any coin campaign; never backfill from a signup or admin action.';