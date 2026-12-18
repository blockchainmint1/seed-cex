-- The public market feed (cmc_market_snapshot, SECURITY INVOKER) and the BTC/TSD book read filter orders on
-- settlement_model, but anon had no column read on it, so /summary and /ticker answered 500.
-- The value is a non-identifying settlement label and is already anon-readable on public.trades.
GRANT SELECT (settlement_model) ON public.orders TO anon;