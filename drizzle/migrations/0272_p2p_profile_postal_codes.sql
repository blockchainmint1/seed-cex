ALTER TABLE public.p2p_profiles
  ADD COLUMN postal_code text;

ALTER TABLE public.p2p_profiles
  ADD CONSTRAINT p2p_profiles_postal_code_format CHECK (
    postal_code IS NULL OR (
      char_length(postal_code) BETWEEN 2 AND 20
      AND postal_code ~ '^[A-Za-z0-9][A-Za-z0-9 -]*[A-Za-z0-9]$'
    )
  );