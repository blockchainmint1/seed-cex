ALTER TABLE public.p2p_profiles
  ADD COLUMN IF NOT EXISTS one_tap_release boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS one_tap_changed_at timestamptz;
COMMENT ON COLUMN public.p2p_profiles.one_tap_release IS 'Seller chose one-tap Telegram approval for P2P releases (off by default; server-written after a fresh 2FA code). Never public.';
REVOKE SELECT (one_tap_release, one_tap_changed_at) ON public.p2p_profiles FROM anon, authenticated;