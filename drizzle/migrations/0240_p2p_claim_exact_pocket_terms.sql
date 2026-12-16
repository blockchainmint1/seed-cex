DO $fix$
DECLARE
  src text;
  needle text;
BEGIN
  src := pg_get_functiondef('public.claim_p2p_release(uuid)'::regprocedure);
  needle := '  forced boolean;';
  ASSERT position(needle IN src) > 0, 'claim declaration anchor missing';
  src := replace(src, needle, '  forced boolean;
  required_coin text;');
  needle := '  IF a.status <> ''approved'' OR a.expires_at <= now() THEN RAISE EXCEPTION ''This release approval is not live''; END IF;';
  ASSERT position(needle IN src) > 0, 'claim live-check anchor missing';
  src := replace(src, needle, needle || '
  IF a.user_id <> t.seller_id OR a.asset <> t.asset OR a.amount <> t.crypto_amount OR a.to_address <> t.buyer_address THEN
    RAISE EXCEPTION ''The release terms do not match the trade'';
  END IF;
  IF NOT (
    (t.asset = ''TSD'' AND a.leg = ''tsd'') OR (t.asset = ''TXC'' AND a.leg = ''txc'') OR
    (t.asset = ''ISK'' AND a.leg = ''isk'') OR (t.asset = ''ZCU'' AND a.leg = ''zcu'') OR
    (t.asset = ''BTC'' AND a.leg = ''wbtc'') OR (t.asset = ''USDC'' AND a.leg = ''usdc'') OR
    (t.asset = ''USDT'' AND a.leg = ''usdt'') OR (t.asset = ''XMR'' AND a.leg = ''xmr'')
  ) THEN
    RAISE EXCEPTION ''The release coin leg does not match the trade asset'';
  END IF;
  required_coin := CASE
    WHEN t.asset IN (''TSD'', ''BTC'', ''TXC'') THEN ''TXC''
    WHEN t.asset = ''ISK'' THEN ''ISK''
    WHEN t.asset = ''XMR'' THEN ''XMR''
    ELSE ''EVM''
  END;
  IF NOT EXISTS (
    SELECT 1 FROM public.hme_links l
    WHERE l.id = a.link_id AND l.user_id = t.seller_id AND l.status = ''active''
  ) OR NOT EXISTS (
    SELECT 1 FROM public.pocket_addresses p
    WHERE p.link_id = a.link_id AND p.user_id = t.seller_id AND p.coin = required_coin AND p.address = a.from_address
  ) THEN
    RAISE EXCEPTION ''The release pocket or source address is no longer verified'';
  END IF;');
  EXECUTE src;

  src := pg_get_functiondef('public.force_p2p_release(uuid,uuid,timestamptz,uuid,uuid,text,text)'::regprocedure);
  needle := '  IF live.id IS NOT NULL AND live.meta->>''forced_by_admin'' IS NOT NULL AND live.expires_at > now() THEN';
  ASSERT position(needle IN src) > 0, 'forced live-approval anchor missing';
  src := replace(src, needle, needle || '
    IF live.user_id <> t.seller_id OR live.link_id <> _link OR live.from_address <> _from
       OR live.leg <> _leg OR live.asset <> t.asset OR live.amount <> t.crypto_amount
       OR live.to_address <> t.buyer_address THEN
      RAISE EXCEPTION ''The existing emergency authorization no longer matches this pocket or trade'';
    END IF;');
  EXECUTE src;
END $fix$;