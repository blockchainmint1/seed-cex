REVOKE ALL ON public.p2p_profiles FROM anon, authenticated;
GRANT SELECT (user_id, handle, bio, location, languages, hours, country, tz, hours_from, hours_to, away, last_seen_at, created_at, updated_at) ON public.p2p_profiles TO anon, authenticated;
GRANT ALL ON public.p2p_profiles TO service_role;
COMMENT ON COLUMN public.p2p_profiles.payment_details IS 'Private seller payment instructions. Read/write only through authenticated, owner/participant-checked server handlers; no anon/authenticated column grant.';
COMMENT ON COLUMN public.p2p_profiles.quick_replies IS 'Private seller saved replies. Server-only column, excluded from public seller profile grants.';