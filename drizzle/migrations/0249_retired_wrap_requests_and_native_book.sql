CREATE INDEX orders_native_bitcoin_book ON public.orders(pair,settlement_model,status,price,created_at) WHERE pair='BTC_TSD';
CREATE FUNCTION public.guard_retired_wrap_request() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF TG_TABLE_NAME='wrap_orders' AND upper(NEW.base_symbol) IN ('BTC','ETH','LTC') THEN RAISE EXCEPTION 'TEXITcoin wrapped BTC, ETH and LTC are retired'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_retired_wrap_request BEFORE INSERT ON public.wrap_orders FOR EACH ROW EXECUTE FUNCTION public.guard_retired_wrap_request();
CREATE FUNCTION public.guard_retired_send_approval() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF NEW.leg IN ('wbtc','weth','wltc') THEN RAISE EXCEPTION 'TEXITcoin wrapped BTC, ETH and LTC are retired'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_retired_send_approval BEFORE INSERT ON public.send_approvals FOR EACH ROW EXECUTE FUNCTION public.guard_retired_send_approval();
REVOKE ALL ON FUNCTION public.guard_retired_wrap_request(),public.guard_retired_send_approval() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.cmc_market_snapshot()
RETURNS TABLE (pair text,last_price numeric,prior_price numeric,first_price_24h numeric,high_24h numeric,low_24h numeric,base_volume numeric,quote_volume numeric,best_bid numeric,best_ask numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
WITH printed AS (SELECT t.pair,t.price,t.amount,t.created_at FROM public.trades t WHERE t.status NOT IN ('timed_out','refunded') AND t.first_sent_at IS NOT NULL),
day AS (SELECT p.pair,max(p.price) AS high_24h,min(p.price) AS low_24h,sum(p.amount) AS base_volume,sum(p.amount*p.price) AS quote_volume,(array_agg(p.price ORDER BY p.created_at ASC))[1] AS first_price_24h FROM printed p WHERE p.created_at>=now()-interval '24 hours' GROUP BY p.pair),
last AS (SELECT DISTINCT ON(p.pair) p.pair,p.price FROM printed p ORDER BY p.pair,p.created_at DESC),
prior AS (SELECT DISTINCT ON(p.pair) p.pair,p.price FROM printed p WHERE p.created_at<now()-interval '24 hours' ORDER BY p.pair,p.created_at DESC),
book AS (SELECT o.pair,max(o.price) FILTER(WHERE o.side='buy') AS best_bid,min(o.price) FILTER(WHERE o.side='sell') AS best_ask FROM public.orders o WHERE o.status IN ('open','partial') AND o.amount-o.filled>0 AND o.pair<>'ETH_TSD' AND (o.pair<>'BTC_TSD' OR o.settlement_model='native_btc') GROUP BY o.pair),
pairs AS (SELECT pair FROM last UNION SELECT pair FROM book)
SELECT x.pair,l.price,pr.price,d.first_price_24h,d.high_24h,d.low_24h,coalesce(d.base_volume,0),coalesce(d.quote_volume,0),b.best_bid,b.best_ask FROM pairs x LEFT JOIN last l USING(pair) LEFT JOIN prior pr USING(pair) LEFT JOIN day d USING(pair) LEFT JOIN book b USING(pair);
$$;
REVOKE ALL ON FUNCTION public.cmc_market_snapshot() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cmc_market_snapshot() TO anon,authenticated,service_role;