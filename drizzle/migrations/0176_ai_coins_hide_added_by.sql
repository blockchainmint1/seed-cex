REVOKE SELECT ON public.ai_coins FROM anon, authenticated;
GRANT SELECT (id, symbol, name, rank, market_cap, image, active, swap_coin, binance_symbol, binance_ok, updated_at) ON public.ai_coins TO anon, authenticated;
GRANT ALL ON public.ai_coins TO service_role;