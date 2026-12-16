-- wBTC is retired (Bobby, Dec 16 2026). A P2P Bitcoin sale now sends real Bitcoin from the
-- seller's BTC pocket, so the two release functions must expect the 'btc' leg and a
-- verified BTC pocket address instead of 'wbtc' on the TEXITcoin pocket. No P2P Bitcoin
-- ad or trade has ever existed, so nothing in flight changes. Each live definition is
-- rewritten in place; every needle must appear exactly once or the migration stops.
DO $do$
DECLARE
  d text;
  fn regprocedure;
  pair text[];
  n int;
  swaps text[][] := ARRAY[
    ARRAY[$s$(t.asset = 'BTC' AND _leg = 'wbtc')$s$, $s$(t.asset = 'BTC' AND _leg = 'btc')$s$, 'force'],
    ARRAY[$s$(t.asset = 'BTC' AND a.leg = 'wbtc')$s$, $s$(t.asset = 'BTC' AND a.leg = 'btc')$s$, 'claim'],
    ARRAY[$s$WHEN t.asset IN ('TSD', 'BTC', 'TXC') THEN 'TXC'$s$, $s$WHEN t.asset IN ('TSD', 'TXC') THEN 'TXC'
    WHEN t.asset = 'BTC' THEN 'BTC'$s$, 'both']
  ];
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.force_p2p_release(uuid,uuid,timestamptz,uuid,uuid,text,text)'::regprocedure,
    'public.claim_p2p_release(uuid)'::regprocedure
  ] LOOP
    d := pg_get_functiondef(fn);
    FOREACH pair SLICE 1 IN ARRAY swaps LOOP
      CONTINUE WHEN pair[3] = 'force' AND fn::text NOT LIKE '%force_p2p_release%';
      CONTINUE WHEN pair[3] = 'claim' AND fn::text NOT LIKE '%claim_p2p_release%';
      n := (length(d) - length(replace(d, pair[1], ''))) / length(pair[1]);
      IF n <> 1 THEN RAISE EXCEPTION 'Expected exactly one "%" in %, found %', pair[1], fn, n; END IF;
      d := replace(d, pair[1], pair[2]);
    END LOOP;
    IF position('wbtc' IN d) > 0 THEN RAISE EXCEPTION '% still mentions wbtc', fn; END IF;
    EXECUTE d;
  END LOOP;
END
$do$;