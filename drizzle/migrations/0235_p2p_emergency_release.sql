CREATE TABLE public.p2p_forced_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trade_id uuid NOT NULL REFERENCES public.p2p_trades(id),
  approval_id uuid NOT NULL UNIQUE REFERENCES public.send_approvals(id),
  source_approval_id uuid NOT NULL REFERENCES public.send_approvals(id),
  admin_id uuid NOT NULL,
  code_verified_at timestamptz NOT NULL,
  system_error text NOT NULL,
  asset text NOT NULL,
  amount numeric(30,8) NOT NULL CHECK (amount > 0),
  from_address text NOT NULL,
  to_address text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.p2p_forced_releases TO service_role;
REVOKE ALL ON public.p2p_forced_releases FROM PUBLIC, anon, authenticated;
ALTER TABLE public.p2p_forced_releases ENABLE ROW LEVEL SECURITY;
CREATE INDEX p2p_forced_releases_trade_idx ON public.p2p_forced_releases (trade_id, created_at DESC);
CREATE INDEX p2p_forced_releases_admin_idx ON public.p2p_forced_releases (admin_id, created_at DESC);
COMMENT ON TABLE public.p2p_forced_releases IS 'Permanent server-only evidence for Bobby-approved emergency P2P releases after a recorded Seeds technical failure. Never an owner Telegram approval.';

CREATE FUNCTION public.p2p_forced_release_history_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'Emergency P2P release records are append-only';
END $$;
CREATE TRIGGER p2p_forced_releases_history
BEFORE UPDATE OR DELETE ON public.p2p_forced_releases
FOR EACH ROW EXECUTE FUNCTION public.p2p_forced_release_history_guard();

CREATE FUNCTION public.force_p2p_release(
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
  IF NOT EXISTS (
    SELECT 1 FROM public.hme_links l
    WHERE l.id = _link AND l.user_id = t.seller_id AND l.status = 'active'
  ) THEN
    RAISE EXCEPTION 'The seller pocket link is no longer active';
  END IF;

  SELECT * INTO src FROM public.send_approvals
  WHERE id = _source AND purpose = 'p2p_release' AND ref_id = t.id
  FOR UPDATE;
  IF NOT FOUND OR src.user_id <> t.seller_id OR src.status <> 'used'
     OR src.error IS NULL OR src.txid IS NOT NULL
     OR src.amount <> t.crypto_amount OR src.to_address <> t.buyer_address THEN
    RAISE EXCEPTION 'The recorded technical failure does not match this trade';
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
    RETURN live.id;
  END IF;

  UPDATE public.send_approvals
  SET status = 'cancelled', decided_at = now(), error = 'Replaced by an emergency admin release'
  WHERE purpose = 'p2p_release' AND ref_id = t.id AND status IN ('pending', 'approved');

  -- A seller callback may have claimed the former live approval while it was cancelled.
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
COMMENT ON FUNCTION public.force_p2p_release(uuid, uuid, timestamptz, uuid, uuid, text, text) IS 'Called only after requireAdmin, fresh signed-session TOTP and the tested Seeds-system-error classifier. Atomically replaces any live seller request with one exact-terms emergency approval and its permanent admin evidence.';