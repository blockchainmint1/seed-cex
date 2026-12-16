ALTER TABLE public.p2p_trades
  ADD COLUMN outside_delivery boolean NOT NULL DEFAULT false,
  ADD COLUMN buyer_address_confirmed_at timestamptz,
  ADD COLUMN delivery_app_claim text;

COMMENT ON COLUMN public.p2p_trades.outside_delivery IS 'True when the buyer supplied a destination outside their Seeds trading pocket.';
COMMENT ON COLUMN public.p2p_trades.buyer_address_confirmed_at IS 'When the buyer confirmed the outside delivery address belongs to them; null for pocket deliveries and older trades.';
COMMENT ON COLUMN public.p2p_trades.delivery_app_claim IS 'UNVERIFIED app key carried by the opened link; not proof of origin. Never display as an endorsement.';