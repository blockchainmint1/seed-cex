-- Audit SI1 (Dec 18, 2026): one fence for signed-but-unresolved TXC / ISK / LTC payments.
-- The first signed transaction to claim a coin keeps it until that transaction is buried in the
-- chain or proved dead by a confirmed conflicting spend. A different transaction spending a
-- claimed coin is refused before it is ever handed to a node. No time-based release.

CREATE TABLE public.utxo_signed_transactions(
 chain text NOT NULL CHECK (chain IN ('txc','isk','ltc')),
 txid text NOT NULL CHECK (txid ~ '^[a-f0-9]{64}$'),
 raw text NOT NULL CHECK (raw ~ '^[a-f0-9]+$'),
 created_at timestamptz NOT NULL DEFAULT now(),
 checked_at timestamptz,
 confirmed_at timestamptz,
 dead_at timestamptz,
 dead_reason text,
 PRIMARY KEY (chain,txid),
 CHECK (NOT (confirmed_at IS NOT NULL AND dead_at IS NOT NULL)),
 CHECK ((dead_at IS NULL) = (dead_reason IS NULL))
);
CREATE INDEX utxo_signed_transactions_open ON public.utxo_signed_transactions(checked_at NULLS FIRST, created_at) WHERE confirmed_at IS NULL AND dead_at IS NULL;

CREATE TABLE public.utxo_signed_inputs(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 chain text NOT NULL,
 prev_txid text NOT NULL CHECK (prev_txid ~ '^[a-f0-9]{64}$'),
 vout integer NOT NULL CHECK (vout>=0),
 txid text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 released_at timestamptz,
 FOREIGN KEY (chain,txid) REFERENCES public.utxo_signed_transactions(chain,txid)
);
CREATE UNIQUE INDEX utxo_signed_inputs_live ON public.utxo_signed_inputs(chain,prev_txid,vout) WHERE released_at IS NULL;
CREATE INDEX utxo_signed_inputs_payment ON public.utxo_signed_inputs(chain,txid);

ALTER TABLE public.utxo_signed_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.utxo_signed_inputs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.utxo_signed_transactions, public.utxo_signed_inputs FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.utxo_signed_transactions, public.utxo_signed_inputs TO service_role;
COMMENT ON TABLE public.utxo_signed_transactions IS 'Every TXC/ISK/LTC transaction Seeds signed and was about to send. Written only by record_utxo_signed_inputs and settle_utxo_signed_tx.';
COMMENT ON TABLE public.utxo_signed_inputs IS 'Coins claimed by a signed transaction. A live row (released_at IS NULL) keeps every other Seeds payment off that coin.';

CREATE FUNCTION public.guard_utxo_signed_history() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Signed payment history is permanent'; END IF;
 IF TG_TABLE_NAME='utxo_signed_transactions' THEN
  IF NEW.chain<>OLD.chain OR NEW.txid<>OLD.txid OR NEW.raw<>OLD.raw OR NEW.created_at<>OLD.created_at
   OR (OLD.confirmed_at IS NOT NULL AND NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at)
   OR (OLD.dead_at IS NOT NULL AND (NEW.dead_at IS DISTINCT FROM OLD.dead_at OR NEW.dead_reason IS DISTINCT FROM OLD.dead_reason)) THEN
   RAISE EXCEPTION 'Signed payment history is permanent';
  END IF;
 ELSE
  IF NEW.id<>OLD.id OR NEW.chain<>OLD.chain OR NEW.prev_txid<>OLD.prev_txid OR NEW.vout<>OLD.vout OR NEW.txid<>OLD.txid OR NEW.created_at<>OLD.created_at
   OR (OLD.released_at IS NOT NULL AND NEW.released_at IS DISTINCT FROM OLD.released_at) THEN
   RAISE EXCEPTION 'Signed payment history is permanent';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_utxo_signed_transactions BEFORE UPDATE OR DELETE ON public.utxo_signed_transactions FOR EACH ROW EXECUTE FUNCTION public.guard_utxo_signed_history();
CREATE TRIGGER guard_utxo_signed_inputs BEFORE UPDATE OR DELETE ON public.utxo_signed_inputs FOR EACH ROW EXECUTE FUNCTION public.guard_utxo_signed_history();
CREATE TRIGGER guard_utxo_signed_transactions_truncate BEFORE TRUNCATE ON public.utxo_signed_transactions FOR EACH STATEMENT EXECUTE FUNCTION public.guard_utxo_signed_history();
CREATE TRIGGER guard_utxo_signed_inputs_truncate BEFORE TRUNCATE ON public.utxo_signed_inputs FOR EACH STATEMENT EXECUTE FUNCTION public.guard_utxo_signed_history();

CREATE FUNCTION public.utxo_compact_size(_b bytea,_p integer) RETURNS TABLE(n bigint,nextpos integer) LANGUAGE plpgsql IMMUTABLE SET search_path=public AS $$
DECLARE tag integer;w integer;j integer;v bigint:=0;
BEGIN
 IF _p<0 OR _p>=length(_b) THEN RAISE EXCEPTION 'Truncated transaction bytes'; END IF;
 tag:=get_byte(_b,_p); IF tag<253 THEN RETURN QUERY SELECT tag::bigint,_p+1; RETURN; END IF;
 w:=CASE tag WHEN 253 THEN 2 WHEN 254 THEN 4 ELSE 8 END;
 IF _p+w>=length(_b) THEN RAISE EXCEPTION 'Truncated transaction length'; END IF;
 FOR j IN 0..w-1 LOOP v:=v+get_byte(_b,_p+1+j)::bigint*(256::numeric^j)::bigint; END LOOP;
 IF v>400000 OR v<0 THEN RAISE EXCEPTION 'Invalid transaction length'; END IF;
 RETURN QUERY SELECT v,_p+1+w;
END $$;

-- The coins a raw transaction spends, read from its own bytes.
CREATE FUNCTION public.utxo_signed_input_refs(_raw text) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=public AS $$
DECLARE b bytea;p integer:=4;c record;z record;i integer;j integer;prev text;v bigint;refs jsonb:='[]'::jsonb;
BEGIN
 IF _raw IS NULL OR _raw!~'^[a-f0-9]+$' OR length(_raw)%2<>0 OR length(_raw)>800000 THEN RAISE EXCEPTION 'Invalid transaction bytes'; END IF;
 b:=decode(_raw,'hex'); IF length(b)<10 THEN RAISE EXCEPTION 'Truncated transaction bytes'; END IF;
 IF get_byte(b,p)=0 AND get_byte(b,p+1)=1 THEN p:=p+2; END IF;
 SELECT * INTO c FROM public.utxo_compact_size(b,p);p:=c.nextpos;
 IF c.n<1 OR c.n>5000 THEN RAISE EXCEPTION 'Invalid transaction input count'; END IF;
 FOR i IN 1..c.n LOOP
  IF p+36>length(b) THEN RAISE EXCEPTION 'Truncated transaction input'; END IF;
  prev:='';FOR j IN REVERSE 31..0 LOOP prev:=prev||lpad(to_hex(get_byte(b,p+j)),2,'0');END LOOP;
  v:=get_byte(b,p+32)::bigint+get_byte(b,p+33)::bigint*256+get_byte(b,p+34)::bigint*65536+get_byte(b,p+35)::bigint*16777216;
  IF v>2147483647 THEN RAISE EXCEPTION 'Invalid transaction output index';END IF;
  refs:=refs||jsonb_build_array(jsonb_build_object('txid',prev,'vout',v));p:=p+36;
  SELECT * INTO z FROM public.utxo_compact_size(b,p);p:=z.nextpos+z.n+4;
  IF p>length(b) THEN RAISE EXCEPTION 'Truncated transaction input';END IF;
 END LOOP;
 IF (SELECT count(*) FROM jsonb_array_elements(refs))<>(SELECT count(DISTINCT x::text) FROM jsonb_array_elements(refs)x) THEN RAISE EXCEPTION 'Duplicate transaction inputs'; END IF;
 RETURN refs;
END $$;

-- The transaction id of raw bytes, hashed here rather than trusted from the caller (witness data, if any, is left out as the network does).
CREATE FUNCTION public.utxo_raw_txid(_raw text) RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path=public AS $$
DECLARE b bytea;h bytea;t text:='';j integer;p integer:=4;witness boolean;c record;z record;i integer;first integer;last integer;
BEGIN
 IF _raw IS NULL OR _raw!~'^[a-f0-9]+$' OR length(_raw)%2<>0 OR length(_raw)>800000 THEN RAISE EXCEPTION 'Invalid transaction bytes'; END IF;
 b:=decode(_raw,'hex'); IF length(b)<10 THEN RAISE EXCEPTION 'Truncated transaction bytes'; END IF;
 witness:=get_byte(b,p)=0 AND get_byte(b,p+1)=1;
 IF witness THEN p:=p+2; END IF;
 first:=p;
 SELECT * INTO c FROM public.utxo_compact_size(b,p);p:=c.nextpos;
 IF c.n<1 OR c.n>5000 THEN RAISE EXCEPTION 'Invalid transaction input count'; END IF;
 FOR i IN 1..c.n LOOP
  p:=p+36; SELECT * INTO z FROM public.utxo_compact_size(b,p);p:=z.nextpos+z.n+4;
  IF p>length(b) THEN RAISE EXCEPTION 'Truncated transaction input';END IF;
 END LOOP;
 SELECT * INTO c FROM public.utxo_compact_size(b,p);p:=c.nextpos;
 IF c.n<1 OR c.n>5000 THEN RAISE EXCEPTION 'Invalid transaction output count'; END IF;
 FOR i IN 1..c.n LOOP
  p:=p+8; SELECT * INTO z FROM public.utxo_compact_size(b,p);p:=z.nextpos+z.n;
  IF p>length(b) THEN RAISE EXCEPTION 'Truncated transaction output';END IF;
 END LOOP;
 last:=p;
 IF last+4>length(b) OR (NOT witness AND last+4<>length(b)) THEN RAISE EXCEPTION 'Invalid transaction end'; END IF;
 h:=sha256(sha256(substring(b FROM 1 FOR 4)||substring(b FROM first+1 FOR last-first)||substring(b FROM length(b)-3 FOR 4)));
 FOR j IN REVERSE 31..0 LOOP t:=t||lpad(to_hex(get_byte(h,j)),2,'0'); END LOOP;
 RETURN t;
END $$;

-- Called before any node sees the bytes. Same bytes again: fine. Another transaction on a claimed coin: refused.
CREATE FUNCTION public.record_utxo_signed_inputs(_chain text,_txid text,_raw text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE old public.utxo_signed_transactions; i record; claimed text; hashed text;
BEGIN
 IF _chain IS NULL OR _chain NOT IN ('txc','isk','ltc') OR _txid IS NULL OR _txid !~ '^[a-f0-9]{64}$' OR _raw IS NULL OR _raw !~ '^[a-f0-9]+$' OR length(_raw)%2<>0 OR length(_raw)>800000 THEN
  RAISE EXCEPTION 'Invalid signed payment evidence';
 END IF;
 hashed:=public.utxo_raw_txid(_raw);
 IF hashed<>_txid THEN RAISE EXCEPTION 'Signed payment evidence does not match its transaction id'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('utxo-payment:'||_chain||':'||_txid,0));
 SELECT * INTO old FROM public.utxo_signed_transactions WHERE chain=_chain AND txid=_txid;
 IF FOUND THEN
  IF old.raw<>_raw THEN RAISE EXCEPTION 'Signed payment evidence does not match'; END IF;
  IF old.dead_at IS NOT NULL THEN RAISE EXCEPTION 'This payment can never confirm: one of its coins was spent by another confirmed transaction. Nothing was sent.'; END IF;
  -- Buried payments keep no live claims; sending the same bytes again is harmless.
  IF old.confirmed_at IS NOT NULL THEN RETURN true; END IF;
 ELSE
  INSERT INTO public.utxo_signed_transactions(chain,txid,raw) VALUES(_chain,_txid,_raw);
 END IF;
 FOR i IN SELECT x->>'txid' AS prev,(x->>'vout')::integer AS vout FROM jsonb_array_elements(public.utxo_signed_input_refs(_raw))x ORDER BY x->>'txid',(x->>'vout')::integer LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('utxo-input:'||_chain||':'||i.prev||':'||i.vout,0));
  SELECT txid INTO claimed FROM public.utxo_signed_inputs WHERE chain=_chain AND prev_txid=i.prev AND vout=i.vout AND released_at IS NULL;
  IF claimed IS NOT NULL AND claimed<>_txid THEN RAISE EXCEPTION 'A coin in this payment is already reserved by another Seeds payment. Nothing was sent.'; END IF;
  IF claimed IS NULL THEN INSERT INTO public.utxo_signed_inputs(chain,prev_txid,vout,txid) VALUES(_chain,i.prev,i.vout,_txid); END IF;
 END LOOP;
 RETURN true;
END $$;

-- Final outcomes only. 'confirmed': buried in the chain. 'dead': one of its own coins was spent by another confirmed transaction.
CREATE FUNCTION public.settle_utxo_signed_tx(_chain text,_txid text,_outcome text,_spent_prev text DEFAULT NULL,_spent_vout integer DEFAULT NULL) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t public.utxo_signed_transactions;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('utxo-payment:'||_chain||':'||_txid,0));
 SELECT * INTO t FROM public.utxo_signed_transactions WHERE chain=_chain AND txid=_txid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unknown signed payment'; END IF;
 IF t.confirmed_at IS NOT NULL THEN RETURN 'confirmed'; END IF;
 IF t.dead_at IS NOT NULL THEN RETURN 'dead'; END IF;
 IF _outcome='checked' THEN
  UPDATE public.utxo_signed_transactions SET checked_at=now() WHERE chain=_chain AND txid=_txid;
  RETURN 'waiting';
 ELSIF _outcome='confirmed' THEN
  UPDATE public.utxo_signed_transactions SET confirmed_at=now(), checked_at=now() WHERE chain=_chain AND txid=_txid;
 ELSIF _outcome='dead' THEN
  IF NOT EXISTS (SELECT 1 FROM public.utxo_signed_inputs WHERE chain=_chain AND txid=_txid AND prev_txid=_spent_prev AND vout=_spent_vout AND released_at IS NULL) THEN
   RAISE EXCEPTION 'The spent coin is not one this payment holds';
  END IF;
  UPDATE public.utxo_signed_transactions SET dead_at=now(), checked_at=now(), dead_reason='conflict:'||_spent_prev||':'||_spent_vout WHERE chain=_chain AND txid=_txid;
 ELSE
  RAISE EXCEPTION 'Unknown outcome';
 END IF;
 UPDATE public.utxo_signed_inputs SET released_at=now() WHERE chain=_chain AND txid=_txid AND released_at IS NULL;
 RETURN _outcome;
END $$;

REVOKE ALL ON FUNCTION public.guard_utxo_signed_history(), public.utxo_compact_size(bytea,integer), public.utxo_signed_input_refs(text), public.utxo_raw_txid(text),
 public.record_utxo_signed_inputs(text,text,text), public.settle_utxo_signed_tx(text,text,text,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_utxo_signed_inputs(text,text,text), public.settle_utxo_signed_tx(text,text,text,text,integer) TO service_role;
