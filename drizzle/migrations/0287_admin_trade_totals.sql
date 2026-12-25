-- SEEDS-007: the admin overview totals as one database read over every trade.
-- Reading the rows into the app a page at a time had a ceiling (200,000 rows) and could count a
-- trade twice when rows arrived between pages. One statement sees one consistent set and has no ceiling.
-- The rules are tradeTotals in src/lib/admin-accounts.ts (admin-overview-database.test.ts runs both on
-- the same rows): open = still being settled; a called-off match (timed out, refunded) never traded.
CREATE FUNCTION public.admin_trade_totals(_since timestamptz)
RETURNS TABLE(open_trades bigint, trades_all bigint, trades_24h bigint, traded_quote_value_all numeric, traded_quote_value_24h numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT
    count(*) FILTER (WHERE status IN ('matched','maker_funded','taker_funded','both_funded','disputed')),
    count(*) FILTER (WHERE status NOT IN ('timed_out','refunded')),
    count(*) FILTER (WHERE status NOT IN ('timed_out','refunded') AND created_at >= _since),
    coalesce(sum(price * amount) FILTER (WHERE status NOT IN ('timed_out','refunded')), 0),
    coalesce(sum(price * amount) FILTER (WHERE status NOT IN ('timed_out','refunded') AND created_at >= _since), 0)
  FROM public.trades;
$$;
REVOKE ALL ON FUNCTION public.admin_trade_totals(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_trade_totals(timestamptz) TO service_role;
