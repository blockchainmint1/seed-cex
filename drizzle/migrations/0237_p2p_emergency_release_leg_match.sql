DO $$
DECLARE
  def text;
  old_check text := 'OR src.error IS NULL OR src.txid IS NOT NULL
     OR src.amount <> t.crypto_amount OR src.to_address <> t.buyer_address THEN';
  new_check text := 'OR src.error IS NULL OR src.txid IS NOT NULL OR src.leg <> _leg
     OR src.amount <> t.crypto_amount OR src.to_address <> t.buyer_address THEN';
BEGIN
  def := pg_get_functiondef('public.force_p2p_release(uuid,uuid,timestamptz,uuid,uuid,text,text)'::regprocedure);
  IF (length(def) - length(replace(def, old_check, ''))) / length(old_check) <> 1 THEN
    RAISE EXCEPTION 'Expected force_p2p_release source check was not found exactly once';
  END IF;
  def := replace(def, old_check, new_check);
  EXECUTE def;
END $$;