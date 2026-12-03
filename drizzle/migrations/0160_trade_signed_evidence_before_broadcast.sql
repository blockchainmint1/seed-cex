CREATE OR REPLACE FUNCTION public.trades_mark_first_sent_from_escrow()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.release_txid IS NOT NULL AND (NEW.status::text IN ('released', 'confirmed') OR NEW.confirmed_at IS NOT NULL) THEN
    UPDATE public.trades SET first_sent_at = COALESCE(NEW.sent_at, now()) WHERE id = NEW.trade_id AND first_sent_at IS NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.trades_mark_first_sent_from_escrow() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER escrows_mark_trade_first_sent
AFTER INSERT OR UPDATE OF release_txid, status, confirmed_at ON public.escrows
FOR EACH ROW EXECUTE FUNCTION public.trades_mark_first_sent_from_escrow();