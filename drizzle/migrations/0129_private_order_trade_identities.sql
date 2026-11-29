REVOKE ALL ON public.orders FROM anon, authenticated;
GRANT SELECT (id, pair, side, order_type, price, amount, filled, status, is_demo, created_at) ON public.orders TO anon;
GRANT SELECT ON public.orders TO authenticated;
GRANT ALL ON public.orders TO service_role;
ALTER POLICY orders_public_book_read ON public.orders TO anon USING (true);
CREATE POLICY orders_member_own_read ON public.orders FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);

REVOKE ALL ON public.trades FROM anon, authenticated;
GRANT SELECT (id, pair, side, price, amount, status, is_demo, created_at, first_sent_at) ON public.trades TO anon;
GRANT SELECT ON public.trades TO authenticated;
GRANT ALL ON public.trades TO service_role;
ALTER POLICY trades_public_tape_read ON public.trades TO anon USING (true);
CREATE POLICY trades_member_own_read ON public.trades FOR SELECT TO authenticated USING ((SELECT auth.uid()) = maker_id OR (SELECT auth.uid()) = taker_id);
COMMENT ON POLICY orders_public_book_read ON public.orders IS 'Anonymous public market data only: column grants exclude user_id and cancel_reason. Required by deployed market.server.ts publishable client.';
COMMENT ON POLICY trades_public_tape_read ON public.trades IS 'Anonymous price-only tape: column grants exclude maker_id, taker_id and settlement internals. first_sent_at remains available for the existing public tape filter; never a private participant id.';