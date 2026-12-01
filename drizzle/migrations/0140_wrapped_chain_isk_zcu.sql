ALTER TABLE public.wrapped_chains DROP CONSTRAINT wrapped_chains_coin_check;
ALTER TABLE public.wrapped_chains ADD CONSTRAINT wrapped_chains_coin_check CHECK (coin IN ('TXC','ISK','ZCU'));
COMMENT ON COLUMN public.wrapped_chains.txc_address IS 'Member''s own native payout address for the swap''s coin (TXC, ISK or ZCU); name kept from the TXC-only version.';