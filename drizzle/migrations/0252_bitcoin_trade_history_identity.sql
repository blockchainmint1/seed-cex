ALTER TABLE public.trades ADD COLUMN settlement_model text NOT NULL DEFAULT 'legacy' CHECK(settlement_model IN ('legacy','native_btc'));
GRANT SELECT(settlement_model) ON public.trades TO anon,authenticated;
CREATE FUNCTION public.guard_trade_settlement_identity() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF TG_OP='INSERT' THEN NEW.settlement_model:=CASE WHEN NEW.pair='BTC_TSD' THEN 'native_btc' ELSE 'legacy' END;
 ELSIF NEW.settlement_model<>OLD.settlement_model OR NEW.pair<>OLD.pair THEN RAISE EXCEPTION 'Trade settlement identity is immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_trade_settlement_identity BEFORE INSERT OR UPDATE ON public.trades FOR EACH ROW EXECUTE FUNCTION public.guard_trade_settlement_identity();
REVOKE ALL ON FUNCTION public.guard_trade_settlement_identity() FROM PUBLIC,anon,authenticated;
DO $$ DECLARE d text;needle text:='AND t.first_sent_at IS NOT NULL';BEGIN
 SELECT pg_get_functiondef('public.cmc_market_snapshot()'::regprocedure) INTO d;
 IF position(needle IN d)=0 THEN RAISE EXCEPTION 'Market history filter anchor missing';END IF;
 EXECUTE replace(d,needle,needle||' AND (t.pair<>''BTC_TSD'' OR t.settlement_model=''native_btc'')');
END $$;