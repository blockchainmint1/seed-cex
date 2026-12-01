REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.trade_events FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.wallets FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.api_keys FROM anon, authenticated;
GRANT ALL ON public.trade_events, public.wallets, public.api_keys TO service_role;