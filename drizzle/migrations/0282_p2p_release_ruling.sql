ALTER TABLE public.p2p_forced_releases
  ADD COLUMN IF NOT EXISTS for_seller boolean;

COMMENT ON COLUMN public.p2p_forced_releases.for_seller IS 'The admin''s recorded judgement about this emergency release: true = the release was for the seller (their own request for help, or a Seeds fault), false = the team released the coins against the seller. Null = recorded before this field existed; the seller score then falls back to the evidence on the trade.';

DROP FUNCTION IF EXISTS public.force_p2p_release(uuid, uuid, timestamptz, uuid, uuid, text, text);

CREATE OR REPLACE FUNCTION public.force_p2p_release(
  _trade uuid,
  _admin uuid,
  _code_verified_at timestamptz,
  _source uuid,
  _link uuid,
  _leg text,
  _from text,
  _for_seller boolean
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  t public.p2p_trades%ROWTYPE;
  src public.send_approvals%ROWTYPE;
  live public.send_approvals%ROWTYPE;
  new_approval uuid;
  required_coin text;
BEGIN
  IF _for_seller IS NULL THEN
    RAISE EXCEPTION 'Record whether this release was for the seller or against them';
  END IF;
  IF _code_verified_at IS NULL
     OR _code_verified_at < now() - interval '2 minutes'
     OR _code_verified_at > now() + interval '1 minute' THEN
    RAISE EXCEPTION 'Enter a fresh authenticator code for this emergency release';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.user_roles r
    JOIN public.profiles p ON p.id = r.user_id
    WHERE r.user_id = _admin AND r.role = 'admin' AND p.closed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Admin required';
  END IF;

  SELECT * INTO t FROM public.p2p_trades WHERE id = _trade FOR UPDATE;
  IF t.reserve_asset IS NOT NULL THEN RAISE EXCEPTION 'A mirrored sale must finish its original USDC conversion; emergency direct delivery is not allowed'; END IF;
  IF NOT FOUND OR t.status <> 'disputed' THEN
    RAISE EXCEPTION 'Only an open P2P dispute can use emergency release';
  END IF;
  IF t.crypto_amount <= 0 OR length(t.buyer_address) = 0 THEN
    RAISE EXCEPTION 'The saved trade terms are invalid';
  END IF;
  IF NOT (
    (t.asset = 'TSD' AND _leg = 'tsd') OR
    (t.asset = 'TXC' AND _leg = 'txc') OR
    (t.asset = 'ISK' AND _leg = 'isk') OR
    (t.asset = 'ZCU' AND _leg = 'zcu') OR
    (t.asset = 'BTC' AND _leg = 'btc') OR
    (t.asset = 'USDC' AND _leg = 'usdc') OR
    (t.asset = 'USDT' AND _leg = 'usdt') OR
    (t.asset = 'XMR' AND _leg = 'xmr')
  ) THEN
    RAISE EXCEPTION 'The emergency coin leg does not match the trade asset';
  END IF;
  required_coin := CASE
    WHEN t.asset IN ('TSD', 'TXC') THEN 'TXC'
    WHEN t.asset = 'BTC' THEN 'BTC'
    WHEN t.asset = 'ISK' THEN 'ISK'
    WHEN t.asset = 'XMR' THEN 'XMR'
    ELSE 'EVM'
  END;
  IF NOT EXISTS (
    SELECT 1 FROM public.hme_links l
    WHERE l.id = _link AND l.user_id = t.seller_id AND l.status = 'active'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.pocket_addresses a
    WHERE a.link_id = _link AND a.user_id = t.seller_id AND a.coin = required_coin AND a.address = _from
  ) THEN
    RAISE EXCEPTION 'The seller pocket or source address is not verified for this link';
  END IF;

  SELECT * INTO src FROM public.send_approvals
  WHERE id = _source AND purpose = 'p2p_release' AND ref_id = t.id
  FOR UPDATE;
  IF NOT FOUND OR src.user_id <> t.seller_id OR src.status <> 'used'
     OR src.error IS NULL OR src.txid IS NOT NULL OR src.leg <> _leg
     OR src.amount <> t.crypto_amount OR src.to_address <> t.buyer_address
     OR src.meta ? 'forced_by_admin' OR NOT public.p2p_seeds_failure(src.error) THEN
    RAISE EXCEPTION 'The recorded Seeds technical failure does not match this trade';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.send_approvals
    WHERE purpose = 'p2p_release' AND ref_id = t.id AND txid IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'A release transaction is already recorded; no second payment may be created';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.send_approvals
    WHERE purpose = 'p2p_release' AND ref_id = t.id AND status = 'used' AND error IS NULL
  ) THEN
    RAISE EXCEPTION 'A release is already in progress';
  END IF;

  SELECT * INTO live FROM public.send_approvals
  WHERE purpose = 'p2p_release' AND ref_id = t.id AND status IN ('pending', 'approved')
  ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF live.id IS NOT NULL AND live.meta->>'forced_by_admin' IS NOT NULL AND live.expires_at > now() THEN
    IF live.user_id <> t.seller_id OR live.link_id <> _link OR live.from_address <> _from
       OR live.leg <> _leg OR live.asset <> t.asset OR live.amount <> t.crypto_amount
       OR live.to_address <> t.buyer_address THEN
      RAISE EXCEPTION 'The existing emergency authorization no longer matches this pocket or trade';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.p2p_forced_releases f
      WHERE f.approval_id = live.id AND f.trade_id = t.id AND f.admin_id::text = live.meta->>'forced_by_admin'
        AND f.code_verified_at = (live.meta->>'admin_code_verified_at')::timestamptz
        AND f.amount = t.crypto_amount AND f.to_address = t.buyer_address
        AND f.for_seller IS NOT DISTINCT FROM _for_seller
    ) THEN
      RAISE EXCEPTION 'The emergency authorization evidence is incomplete';
    END IF;
    RETURN live.id;
  END IF;

  UPDATE public.send_approvals
  SET status = 'cancelled', decided_at = now(), error = 'Replaced by an emergency admin release'
  WHERE purpose = 'p2p_release' AND ref_id = t.id AND status IN ('pending', 'approved');

  IF EXISTS (
    SELECT 1 FROM public.send_approvals
    WHERE purpose = 'p2p_release' AND ref_id = t.id
      AND (txid IS NOT NULL OR (status = 'used' AND error IS NULL))
  ) THEN
    RAISE EXCEPTION 'The ordinary release started first; no emergency payment was created';
  END IF;

  INSERT INTO public.send_approvals (
    user_id, link_id, purpose, ref_id, leg, asset, amount,
    from_address, to_address, status, meta, expires_at, decided_at,
    needs_pin, needs_tap
  ) VALUES (
    t.seller_id, _link, 'p2p_release', t.id, _leg, t.asset, t.crypto_amount,
    _from, t.buyer_address, 'approved',
    jsonb_build_object(
      'resolution', 'release_by_arbitration',
      'actor_id', _admin,
      'forced_by_admin', _admin,
      'admin_code_verified_at', _code_verified_at,
      'source_approval_id', _source,
      'for_seller', _for_seller
    ),
    now() + interval '2 minutes', now(), false, false
  ) RETURNING id INTO new_approval;

  INSERT INTO public.p2p_forced_releases (
    trade_id, approval_id, source_approval_id, admin_id, code_verified_at,
    system_error, asset, amount, from_address, to_address, for_seller
  ) VALUES (
    t.id, new_approval, _source, _admin, _code_verified_at,
    src.error, t.asset, t.crypto_amount, _from, t.buyer_address, _for_seller
  );

  UPDATE public.p2p_trades
  SET resolution = 'release_by_arbitration', resolved_by = _admin
  WHERE id = t.id AND status = 'disputed';

  RETURN new_approval;
END $function$;

REVOKE ALL ON FUNCTION public.force_p2p_release(uuid, uuid, timestamptz, uuid, uuid, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.force_p2p_release(uuid, uuid, timestamptz, uuid, uuid, text, text, boolean) TO service_role;
COMMENT ON FUNCTION public.force_p2p_release(uuid, uuid, timestamptz, uuid, uuid, text, text, boolean) IS 'Called only after requireAdmin, fresh signed-session TOTP and the tested Seeds-system-error classifier. Atomically replaces any live seller request with one exact-terms emergency approval and its permanent admin evidence, including the admin''s recorded judgement about whom the release was for.';