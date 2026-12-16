REVOKE TRUNCATE ON public.p2p_forced_releases FROM service_role;
CREATE TRIGGER p2p_forced_releases_no_truncate
BEFORE TRUNCATE ON public.p2p_forced_releases
FOR EACH STATEMENT EXECUTE FUNCTION public.p2p_forced_release_history_guard();

CREATE FUNCTION public.p2p_seeds_failure(_error text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN _error IS NULL THEN false ELSE
    _error IN (
      'Invalid capacity reservation',
      'Every pocket payment needs its own capacity reservation. Nothing was sent.',
      'Exchange capacity needs its fenced worker claim. Nothing was sent.',
      'Couldn''t save the payment reference. Nothing more was sent.',
      'The payment reference could not be verified. Nothing more was sent.'
    )
    OR _error ~* '^Failed query:'
    OR _error ~* '^permission denied for (function|table|schema)'
    OR _error ~* '^relation "[^"]+" does not exist$'
    OR _error ~* '^column .+ does not exist$'
    OR _error ~* '^function .+ does not exist$'
    OR _error ~* '^Couldn''t (save|record) the (signed payment|payment reference)'
  END
$$;
REVOKE ALL ON FUNCTION public.p2p_seeds_failure(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.p2p_seeds_failure(text) TO service_role;

CREATE FUNCTION public.p2p_forced_approval_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.meta IS DISTINCT FROM OLD.meta THEN
    RAISE EXCEPTION 'Emergency P2P authorization metadata is permanent';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER p2p_forced_approval_guard
BEFORE UPDATE ON public.send_approvals
FOR EACH ROW WHEN (OLD.meta ? 'forced_by_admin')
EXECUTE FUNCTION public.p2p_forced_approval_guard();

CREATE OR REPLACE FUNCTION public.force_p2p_release(
  _trade uuid,
  _admin uuid,
  _code_verified_at timestamptz,
  _source uuid,
  _link uuid,
  _leg text,
  _from text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.p2p_trades%ROWTYPE;
  src public.send_approvals%ROWTYPE;
  live public.send_approvals%ROWTYPE;
  new_approval uuid;
  required_coin text;
BEGIN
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
    (t.asset = 'BTC' AND _leg = 'wbtc') OR
    (t.asset = 'USDC' AND _leg = 'usdc') OR
    (t.asset = 'USDT' AND _leg = 'usdt') OR
    (t.asset = 'XMR' AND _leg = 'xmr')
  ) THEN
    RAISE EXCEPTION 'The emergency coin leg does not match the trade asset';
  END IF;
  required_coin := CASE
    WHEN t.asset IN ('TSD', 'BTC', 'TXC') THEN 'TXC'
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
    IF NOT EXISTS (
      SELECT 1 FROM public.p2p_forced_releases f
      WHERE f.approval_id = live.id AND f.trade_id = t.id AND f.admin_id = live.meta->>'forced_by_admin'
        AND f.code_verified_at = (live.meta->>'admin_code_verified_at')::timestamptz
        AND f.amount = t.crypto_amount AND f.to_address = t.buyer_address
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
      'source_approval_id', _source
    ),
    now() + interval '2 minutes', now(), false, false
  ) RETURNING id INTO new_approval;

  INSERT INTO public.p2p_forced_releases (
    trade_id, approval_id, source_approval_id, admin_id, code_verified_at,
    system_error, asset, amount, from_address, to_address
  ) VALUES (
    t.id, new_approval, _source, _admin, _code_verified_at,
    src.error, t.asset, t.crypto_amount, _from, t.buyer_address
  );

  UPDATE public.p2p_trades
  SET resolution = 'release_by_arbitration', resolved_by = _admin
  WHERE id = t.id AND status = 'disputed';

  RETURN new_approval;
END $$;
REVOKE ALL ON FUNCTION public.force_p2p_release(uuid, uuid, timestamptz, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.force_p2p_release(uuid, uuid, timestamptz, uuid, uuid, text, text) TO service_role;

CREATE FUNCTION public.guard_p2p_release_request(_approval uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  a public.send_approvals%ROWTYPE;
  t public.p2p_trades%ROWTYPE;
BEGIN
  SELECT ref_id INTO a.ref_id FROM public.send_approvals WHERE id = _approval AND purpose = 'p2p_release';
  IF NOT FOUND THEN RAISE EXCEPTION 'Release request not found'; END IF;
  SELECT * INTO t FROM public.p2p_trades WHERE id = a.ref_id FOR UPDATE;
  SELECT * INTO a FROM public.send_approvals WHERE id = _approval FOR UPDATE;
  IF t.status NOT IN ('open', 'paid', 'disputed') THEN RAISE EXCEPTION 'This trade is closed'; END IF;
  IF a.meta ? 'forced_by_admin' THEN RETURN; END IF;
  IF EXISTS (
    SELECT 1 FROM public.send_approvals x
    WHERE x.purpose = 'p2p_release' AND x.ref_id = t.id
      AND (x.txid IS NOT NULL OR (x.status = 'used' AND x.error IS NULL) OR x.meta ? 'forced_by_admin')
  ) THEN
    RAISE EXCEPTION 'Another release ruling or payment already exists for this trade';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.guard_p2p_release_request(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_p2p_release_request(uuid) TO service_role;

CREATE FUNCTION public.claim_p2p_release(_approval uuid) RETURNS public.send_approvals
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  a public.send_approvals%ROWTYPE;
  t public.p2p_trades%ROWTYPE;
  forced boolean;
BEGIN
  SELECT ref_id INTO a.ref_id FROM public.send_approvals WHERE id = _approval AND purpose = 'p2p_release';
  IF NOT FOUND THEN RAISE EXCEPTION 'Release approval not found'; END IF;
  SELECT * INTO t FROM public.p2p_trades WHERE id = a.ref_id FOR UPDATE;
  SELECT * INTO a FROM public.send_approvals WHERE id = _approval FOR UPDATE;
  IF t.status NOT IN ('open', 'paid', 'disputed') THEN RAISE EXCEPTION 'This trade is closed'; END IF;
  IF a.status <> 'approved' OR a.expires_at <= now() THEN RAISE EXCEPTION 'This release approval is not live'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.send_approvals x
    WHERE x.purpose = 'p2p_release' AND x.ref_id = t.id AND x.id <> a.id AND x.txid IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'A release transaction is already recorded';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.send_approvals x
    WHERE x.purpose = 'p2p_release' AND x.ref_id = t.id AND x.id <> a.id AND x.status = 'used' AND x.error IS NULL
  ) THEN
    RAISE EXCEPTION 'Another release is already in progress';
  END IF;
  forced := a.meta->>'forced_by_admin' IS NOT NULL;
  IF NOT forced AND EXISTS (
    SELECT 1 FROM public.send_approvals x
    WHERE x.purpose = 'p2p_release' AND x.ref_id = t.id AND x.meta ? 'forced_by_admin'
  ) THEN
    RAISE EXCEPTION 'An emergency ruling blocks an ordinary seller release';
  END IF;
  IF forced THEN
    IF t.status <> 'disputed' OR t.resolution <> 'release_by_arbitration'
       OR t.resolved_by::text <> a.meta->>'forced_by_admin'
       OR a.needs_tap OR a.needs_pin THEN
      RAISE EXCEPTION 'The emergency ruling does not match this approval';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.p2p_forced_releases f
      WHERE f.approval_id = a.id AND f.trade_id = t.id AND f.admin_id = t.resolved_by
        AND f.code_verified_at = (a.meta->>'admin_code_verified_at')::timestamptz
        AND f.asset = t.asset AND f.amount = t.crypto_amount
        AND f.from_address = a.from_address AND f.to_address = t.buyer_address
    ) THEN
      RAISE EXCEPTION 'The emergency authorization evidence is incomplete';
    END IF;
  END IF;
  UPDATE public.send_approvals SET status = 'used', used_at = now()
  WHERE id = a.id AND status = 'approved' AND expires_at > now()
  RETURNING * INTO a;
  IF NOT FOUND THEN RAISE EXCEPTION 'This release was already claimed'; END IF;
  RETURN a;
END $$;
REVOKE ALL ON FUNCTION public.claim_p2p_release(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_p2p_release(uuid) TO service_role;

CREATE FUNCTION public.cancel_p2p_trade(_trade uuid, _actor uuid, _resolution text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t public.p2p_trades%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.p2p_trades WHERE id = _trade FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trade not found'; END IF;
  IF _resolution = 'refund_by_arbitration' THEN
    IF t.status <> 'disputed' OR t.resolution IS NOT NULL OR NOT EXISTS (
      SELECT 1 FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
      WHERE r.user_id = _actor AND r.role = 'admin' AND p.closed_at IS NULL
    ) THEN RAISE EXCEPTION 'This dispute already has a ruling or is closed'; END IF;
  ELSIF _resolution = 'expired' THEN
    IF t.status <> 'open' OR t.expires_at >= now() THEN RAISE EXCEPTION 'This trade is not ready to expire'; END IF;
  ELSE
    IF t.status <> 'open' OR (_actor <> t.buyer_id AND _actor <> t.seller_id) THEN RAISE EXCEPTION 'This trade cannot be cancelled'; END IF;
    IF (_actor = t.buyer_id AND _resolution <> 'buyer_cancelled') OR (_actor = t.seller_id AND _resolution <> 'seller_cancelled') THEN
      RAISE EXCEPTION 'Cancellation actor does not match the resolution';
    END IF;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.send_approvals a
    WHERE a.purpose = 'p2p_release' AND a.ref_id = t.id
      AND (a.txid IS NOT NULL OR (a.status = 'used' AND a.error IS NULL))
  ) THEN
    RAISE EXCEPTION 'A release is already claimed or recorded; the trade cannot be cancelled';
  END IF;
  UPDATE public.p2p_trades
  SET status = 'cancelled', cancelled_at = now(), resolution = _resolution,
      resolved_by = CASE WHEN _resolution = 'refund_by_arbitration' THEN _actor ELSE NULL END
  WHERE id = t.id;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.cancel_p2p_trade(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_p2p_trade(uuid, uuid, text) TO service_role;