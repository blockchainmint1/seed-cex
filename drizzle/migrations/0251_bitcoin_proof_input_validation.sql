CREATE FUNCTION public.btc_compact_size(_b bytea,_p integer) RETURNS TABLE(n bigint,nextpos integer) LANGUAGE plpgsql IMMUTABLE SET search_path=public AS $$
DECLARE tag integer;w integer;j integer;v bigint:=0;
BEGIN
 IF _p<0 OR _p>=length(_b) THEN RAISE EXCEPTION 'Truncated Bitcoin bytes'; END IF;
 tag:=get_byte(_b,_p); IF tag<253 THEN RETURN QUERY SELECT tag::bigint,_p+1; RETURN; END IF;
 w:=CASE tag WHEN 253 THEN 2 WHEN 254 THEN 4 ELSE 8 END;
 IF _p+w>=length(_b) THEN RAISE EXCEPTION 'Truncated Bitcoin length'; END IF;
 FOR j IN 0..w-1 LOOP v:=v+get_byte(_b,_p+1+j)::bigint*(256::numeric^j)::bigint; END LOOP;
 IF v>400000 OR v<0 THEN RAISE EXCEPTION 'Invalid Bitcoin length'; END IF;
 RETURN QUERY SELECT v,_p+1+w;
END $$;
CREATE FUNCTION public.btc_signed_input_refs(_raw text) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=public AS $$
DECLARE b bytea;p integer:=4;c record;z record;i integer;j integer;prev text;v bigint;refs jsonb:='[]'::jsonb;
BEGIN
 IF _raw IS NULL OR _raw!~'^[a-fA-F0-9]+$' OR length(_raw)%2<>0 OR length(_raw)>800000 THEN RAISE EXCEPTION 'Invalid Bitcoin bytes'; END IF;
 b:=decode(_raw,'hex'); IF length(b)<10 THEN RAISE EXCEPTION 'Truncated Bitcoin bytes'; END IF;
 IF get_byte(b,p)=0 AND get_byte(b,p+1)=1 THEN p:=p+2; END IF;
 SELECT * INTO c FROM public.btc_compact_size(b,p);p:=c.nextpos;
 IF c.n<1 OR c.n>5000 THEN RAISE EXCEPTION 'Invalid Bitcoin input count'; END IF;
 FOR i IN 1..c.n LOOP
  IF p+36>length(b) THEN RAISE EXCEPTION 'Truncated Bitcoin input'; END IF;
  prev:='';FOR j IN REVERSE 31..0 LOOP prev:=prev||lpad(to_hex(get_byte(b,p+j)),2,'0');END LOOP;
  v:=get_byte(b,p+32)::bigint+get_byte(b,p+33)::bigint*256+get_byte(b,p+34)::bigint*65536+get_byte(b,p+35)::bigint*16777216;
  IF v>2147483647 THEN RAISE EXCEPTION 'Invalid Bitcoin output index';END IF;
  refs:=refs||jsonb_build_array(jsonb_build_object('txid',prev,'vout',v));p:=p+36;
  SELECT * INTO z FROM public.btc_compact_size(b,p);p:=z.nextpos+z.n+4;
  IF p>length(b) THEN RAISE EXCEPTION 'Truncated Bitcoin input';END IF;
 END LOOP;
 IF (SELECT count(*) FROM jsonb_array_elements(refs))<>(SELECT count(DISTINCT x::text) FROM jsonb_array_elements(refs)x) THEN RAISE EXCEPTION 'Duplicate Bitcoin inputs'; END IF;
 RETURN refs;
END $$;
DO $$ DECLARE d text;needle text:=' PERFORM pg_advisory_xact_lock(hashtextextended(''btc-payment:''||_txid,0));'; BEGIN
 SELECT pg_get_functiondef('public.record_btc_signed_inputs(text,text,jsonb)'::regprocedure) INTO d;
 IF position(needle IN d)=0 THEN RAISE EXCEPTION 'Bitcoin proof validation anchor missing';END IF;
 d:=replace(d,needle,' IF _inputs<>public.btc_signed_input_refs(_raw) THEN RAISE EXCEPTION ''Signed Bitcoin input evidence does not match''; END IF;'||chr(10)||needle);
 EXECUTE d;
END $$;
REVOKE ALL ON FUNCTION public.btc_compact_size(bytea,integer),public.btc_signed_input_refs(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.btc_signed_input_refs(text) TO service_role;
DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT DISTINCT txid,raw FROM public.swap_payment_evidence WHERE network='btc' AND txid ~ '^[a-f0-9]{64}$'
 UNION SELECT release_txid,sent_raw FROM public.escrows WHERE sent_network='btc' AND release_txid ~ '^[a-f0-9]{64}$' AND sent_raw IS NOT NULL
 LOOP PERFORM public.record_btc_signed_inputs(r.txid,lower(r.raw),public.btc_signed_input_refs(r.raw)); END LOOP;
END $$;