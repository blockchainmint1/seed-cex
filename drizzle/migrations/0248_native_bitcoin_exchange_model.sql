ALTER TYPE public.escrow_leg ADD VALUE IF NOT EXISTS 'btc';
ALTER TABLE public.orders ADD COLUMN settlement_model text NOT NULL DEFAULT 'legacy';
ALTER TABLE public.orders ADD CONSTRAINT orders_settlement_model CHECK (settlement_model IN ('legacy','native_btc'));
CREATE FUNCTION public.guard_native_bitcoin_order() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.pair<>OLD.pair OR NEW.settlement_model<>OLD.settlement_model) THEN RAISE EXCEPTION 'Order settlement terms are immutable'; END IF;
 IF NEW.pair='ETH_TSD' AND (TG_OP='INSERT' OR NEW.filled>OLD.filled) THEN RAISE EXCEPTION 'ETH/TSD is paused: its TEXITcoin wrapped coin is retired'; END IF;
 IF NEW.pair='BTC_TSD' AND NEW.settlement_model<>'native_btc' AND (TG_OP='INSERT' OR NEW.filled>OLD.filled) THEN RAISE EXCEPTION 'Legacy Bitcoin orders cannot fill on the native Bitcoin market'; END IF;
 IF NEW.pair<>'BTC_TSD' AND NEW.settlement_model='native_btc' THEN RAISE EXCEPTION 'Native Bitcoin order model requires BTC/TSD'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_native_bitcoin_order BEFORE INSERT OR UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.guard_native_bitcoin_order();
CREATE FUNCTION public.guard_native_bitcoin_trade() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.pair='BTC_TSD' AND NOT EXISTS(SELECT 1 FROM public.orders m JOIN public.orders t ON t.id=NEW.taker_order_id WHERE m.id=NEW.maker_order_id AND m.pair='BTC_TSD' AND t.pair='BTC_TSD' AND m.settlement_model='native_btc' AND t.settlement_model='native_btc') THEN RAISE EXCEPTION 'Both Bitcoin orders must use native Bitcoin'; END IF;
 IF NEW.pair='ETH_TSD' THEN RAISE EXCEPTION 'ETH/TSD is paused'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_native_bitcoin_trade BEFORE INSERT ON public.trades FOR EACH ROW EXECUTE FUNCTION public.guard_native_bitcoin_trade();
CREATE FUNCTION public.guard_retired_exchange_leg() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.leg::text IN ('wbtc','weth','wltc') THEN RAISE EXCEPTION 'TEXITcoin wrapped BTC, ETH and LTC are retired'; END IF;
 IF NEW.leg::text='btc' AND NOT EXISTS(SELECT 1 FROM public.trades WHERE id=NEW.trade_id AND pair='BTC_TSD') THEN RAISE EXCEPTION 'Bitcoin leg requires a native Bitcoin market trade'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_retired_exchange_leg BEFORE INSERT ON public.escrows FOR EACH ROW EXECUTE FUNCTION public.guard_retired_exchange_leg();
REVOKE ALL ON FUNCTION public.guard_native_bitcoin_order(),public.guard_native_bitcoin_trade(),public.guard_retired_exchange_leg() FROM PUBLIC,anon,authenticated;
COMMENT ON COLUMN public.orders.settlement_model IS 'Immutable settlement identity: legacy orders never become native Bitcoin orders. Native BTC/TSD opening remains application-gated pending audit.';