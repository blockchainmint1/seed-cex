-- One read for the CoinMarketCap summary and ticker: per-market 24h figures and best bid/ask.
-- Read-only, runs with the caller's own rights (the same public book and tape rows the site shows).
-- The trade filter must stay the same as fetchTape (market.server.ts): cancelled-before-payment
-- matches never print, and a trade prints only once its first payment is on the way.
CREATE OR REPLACE FUNCTION public.cmc_market_snapshot()
RETURNS TABLE (
  pair text, last_price numeric, prior_price numeric, first_price_24h numeric,
  high_24h numeric, low_24h numeric, base_volume numeric, quote_volume numeric,
  best_bid numeric, best_ask numeric
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  WITH printed AS (
    SELECT t.pair, t.price, t.amount, t.created_at
    FROM public.trades t
    WHERE t.status NOT IN ('timed_out', 'refunded') AND t.first_sent_at IS NOT NULL
  ),
  day AS (
    SELECT p.pair,
           max(p.price) AS high_24h, min(p.price) AS low_24h,
           sum(p.amount) AS base_volume, sum(p.amount * p.price) AS quote_volume,
           (array_agg(p.price ORDER BY p.created_at ASC))[1] AS first_price_24h
    FROM printed p WHERE p.created_at >= now() - interval '24 hours' GROUP BY p.pair
  ),
  last AS (SELECT DISTINCT ON (p.pair) p.pair, p.price FROM printed p ORDER BY p.pair, p.created_at DESC),
  prior AS (
    SELECT DISTINCT ON (p.pair) p.pair, p.price FROM printed p
    WHERE p.created_at < now() - interval '24 hours' ORDER BY p.pair, p.created_at DESC
  ),
  book AS (
    SELECT o.pair,
           max(o.price) FILTER (WHERE o.side = 'buy') AS best_bid,
           min(o.price) FILTER (WHERE o.side = 'sell') AS best_ask
    FROM public.orders o
    WHERE o.status IN ('open', 'partial') AND o.amount - o.filled > 0 GROUP BY o.pair
  ),
  pairs AS (SELECT pair FROM last UNION SELECT pair FROM book)
  SELECT x.pair, l.price, pr.price, d.first_price_24h, d.high_24h, d.low_24h,
         coalesce(d.base_volume, 0), coalesce(d.quote_volume, 0), b.best_bid, b.best_ask
  FROM pairs x
  LEFT JOIN last l USING (pair) LEFT JOIN prior pr USING (pair)
  LEFT JOIN day d USING (pair) LEFT JOIN book b USING (pair);
$$;
REVOKE ALL ON FUNCTION public.cmc_market_snapshot() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cmc_market_snapshot() TO anon, authenticated, service_role;
