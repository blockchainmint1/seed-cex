CREATE TABLE public.wrapped_chains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  link_id uuid NOT NULL,
  direction text NOT NULL CHECK (direction IN ('buy')),
  coin text NOT NULL CHECK (coin IN ('TXC')),
  pocket text NOT NULL,
  txc_address text NOT NULL,
  amount_in numeric NOT NULL CHECK (amount_in > 0),
  amount_usd numeric NOT NULL DEFAULT 0 CHECK (amount_usd >= 0),
  shown_out numeric NOT NULL CHECK (shown_out > 0),
  min_out numeric NOT NULL CHECK (min_out > 0),
  slippage_bps integer NOT NULL CHECK (slippage_bps BETWEEN 10 AND 1000),
  status text NOT NULL DEFAULT 'awaiting_approval' CHECK (status IN ('awaiting_approval','approved','leg1','wrapped','unwrapping','done','failed','kept_mid','declined','expired','cancelled')),
  approval_id uuid,
  leg1_id uuid,
  wrapped_units text,
  bridge_order_id text,
  bridge_deposit text,
  bridge_amount text,
  send_txid text,
  payout_txid text,
  amount_out numeric,
  error text,
  step_at timestamptz NOT NULL DEFAULT now(),
  working_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.wrapped_chains TO authenticated;
GRANT ALL ON public.wrapped_chains TO service_role;
ALTER TABLE public.wrapped_chains ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read their own wrapped swaps" ON public.wrapped_chains FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE INDEX wrapped_chains_user_idx ON public.wrapped_chains (user_id, created_at DESC);
CREATE INDEX wrapped_chains_open_idx ON public.wrapped_chains (status) WHERE status NOT IN ('done','failed','kept_mid','declined','expired','cancelled');

CREATE OR REPLACE FUNCTION public.wrapped_chains_guard() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Wrapped swaps are permanent records'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.link_id IS DISTINCT FROM OLD.link_id
     OR NEW.direction IS DISTINCT FROM OLD.direction OR NEW.coin IS DISTINCT FROM OLD.coin OR NEW.pocket IS DISTINCT FROM OLD.pocket
     OR NEW.txc_address IS DISTINCT FROM OLD.txc_address OR NEW.amount_in IS DISTINCT FROM OLD.amount_in OR NEW.amount_usd IS DISTINCT FROM OLD.amount_usd
     OR NEW.shown_out IS DISTINCT FROM OLD.shown_out OR NEW.min_out IS DISTINCT FROM OLD.min_out OR NEW.slippage_bps IS DISTINCT FROM OLD.slippage_bps
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'What was agreed for this swap can never change';
  END IF;
  IF (OLD.approval_id IS NOT NULL AND NEW.approval_id IS DISTINCT FROM OLD.approval_id)
     OR (OLD.leg1_id IS NOT NULL AND NEW.leg1_id IS DISTINCT FROM OLD.leg1_id)
     OR (OLD.wrapped_units IS NOT NULL AND NEW.wrapped_units IS DISTINCT FROM OLD.wrapped_units)
     OR (OLD.bridge_order_id IS NOT NULL AND NEW.bridge_order_id IS DISTINCT FROM OLD.bridge_order_id)
     OR (OLD.bridge_deposit IS NOT NULL AND NEW.bridge_deposit IS DISTINCT FROM OLD.bridge_deposit)
     OR (OLD.bridge_amount IS NOT NULL AND NEW.bridge_amount IS DISTINCT FROM OLD.bridge_amount)
     OR (OLD.send_txid IS NOT NULL AND NEW.send_txid IS DISTINCT FROM OLD.send_txid)
     OR (OLD.payout_txid IS NOT NULL AND NEW.payout_txid IS DISTINCT FROM OLD.payout_txid) THEN
    RAISE EXCEPTION 'A recorded swap step can never change';
  END IF;
  IF OLD.status IN ('done','failed','kept_mid','declined','expired','cancelled') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'A finished swap stays finished';
  END IF;
  IF OLD.status = 'awaiting_approval' AND NEW.status NOT IN ('awaiting_approval','declined','expired','cancelled','failed') AND NEW.approval_id IS NULL THEN
    RAISE EXCEPTION 'This swap has not been approved';
  END IF;
  -- The wTXC send to the bridge needs a recorded bridge order first.
  IF NEW.send_txid IS NOT NULL AND (NEW.bridge_order_id IS NULL OR NEW.bridge_deposit IS NULL OR NEW.bridge_amount IS NULL) THEN
    RAISE EXCEPTION 'No bridge order recorded for this send';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wrapped_chains_guard BEFORE UPDATE OR DELETE ON public.wrapped_chains FOR EACH ROW EXECUTE FUNCTION public.wrapped_chains_guard();

CREATE OR REPLACE FUNCTION public.reserve_wrapped_chain(_row jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _user uuid := (_row->>'user_id')::uuid; _id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('wrapped_chain:' || _user::text));
  UPDATE public.wrapped_chains SET status = 'expired', error = COALESCE(error, 'Not approved in time. Nothing was sent.'), updated_at = now()
   WHERE user_id = _user AND status = 'awaiting_approval' AND created_at < now() - interval '15 minutes';
  IF (SELECT count(*) FROM public.wrapped_chains WHERE user_id = _user AND status NOT IN ('done','failed','kept_mid','declined','expired','cancelled')) >= 10 THEN
    RAISE EXCEPTION 'You already have 10 wrapped-coin swaps on their way. Wait for one to finish.';
  END IF;
  INSERT INTO public.wrapped_chains (user_id, link_id, direction, coin, pocket, txc_address, amount_in, amount_usd, shown_out, min_out, slippage_bps)
  VALUES (_user, (_row->>'link_id')::uuid, _row->>'direction', _row->>'coin', lower(_row->>'pocket'), _row->>'txc_address',
          (_row->>'amount_in')::numeric, (_row->>'amount_usd')::numeric, (_row->>'shown_out')::numeric, (_row->>'min_out')::numeric, (_row->>'slippage_bps')::int)
  RETURNING id INTO _id;
  RETURN _id;
END $$;
REVOKE ALL ON FUNCTION public.reserve_wrapped_chain(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_wrapped_chain(jsonb) TO service_role;

ALTER TABLE public.dex_swaps ADD COLUMN wrapped_chain_id uuid;

CREATE OR REPLACE FUNCTION public.dex_swaps_guard()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Token swaps are permanent records';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.link_id IS DISTINCT FROM OLD.link_id
     OR NEW.network IS DISTINCT FROM OLD.network OR NEW.from_address IS DISTINCT FROM OLD.from_address
     OR NEW.tsd_side IS DISTINCT FROM OLD.tsd_side OR NEW.tsd_address IS DISTINCT FROM OLD.tsd_address
     OR NEW.bridge_fee_bps IS DISTINCT FROM OLD.bridge_fee_bps
     OR NEW.token_in IS DISTINCT FROM OLD.token_in OR NEW.token_out IS DISTINCT FROM OLD.token_out
     OR NEW.decimals_in IS DISTINCT FROM OLD.decimals_in OR NEW.decimals_out IS DISTINCT FROM OLD.decimals_out
     OR NEW.amount_in IS DISTINCT FROM OLD.amount_in OR NEW.shown_out IS DISTINCT FROM OLD.shown_out
     OR NEW.slippage_bps IS DISTINCT FROM OLD.slippage_bps OR NEW.amount_usd IS DISTINCT FROM OLD.amount_usd
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'What was agreed for this swap can never change';
  END IF;
  IF (OLD.amount_in_units IS NOT NULL AND NEW.amount_in_units IS DISTINCT FROM OLD.amount_in_units)
     OR (OLD.venue_id IS NOT NULL AND NEW.venue_id IS DISTINCT FROM OLD.venue_id)
     OR (OLD.router IS NOT NULL AND NEW.router IS DISTINCT FROM OLD.router)
     OR (OLD.path IS NOT NULL AND NEW.path IS DISTINCT FROM OLD.path)
     OR (OLD.fees IS NOT NULL AND NEW.fees IS DISTINCT FROM OLD.fees)
     OR (OLD.min_out_units IS NOT NULL AND NEW.min_out_units IS DISTINCT FROM OLD.min_out_units)
     OR (OLD.quoted_out_units IS NOT NULL AND NEW.quoted_out_units IS DISTINCT FROM OLD.quoted_out_units)
     OR (OLD.approval_id IS NOT NULL AND NEW.approval_id IS DISTINCT FROM OLD.approval_id)
     OR (OLD.tsd_route_id IS NOT NULL AND NEW.tsd_route_id IS DISTINCT FROM OLD.tsd_route_id)
     OR (OLD.two_step_id IS NOT NULL AND NEW.two_step_id IS DISTINCT FROM OLD.two_step_id)
     OR (OLD.wrapped_chain_id IS NOT NULL AND NEW.wrapped_chain_id IS DISTINCT FROM OLD.wrapped_chain_id)
     OR (OLD.reset_txid IS NOT NULL AND NEW.reset_txid IS DISTINCT FROM OLD.reset_txid)
     OR (OLD.approve_txid IS NOT NULL AND NEW.approve_txid IS DISTINCT FROM OLD.approve_txid)
     OR (OLD.swap_txid IS NOT NULL AND NEW.swap_txid IS DISTINCT FROM OLD.swap_txid) THEN
    RAISE EXCEPTION 'A recorded swap step can never change';
  END IF;
  IF OLD.status IN ('done', 'failed', 'declined', 'expired', 'cancelled', 'kept_usdc') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'A finished swap stays finished';
  END IF;
  -- A swap moves past its Telegram step only with its own approval, or as a hop of an approved two-step / wrapped swap.
  IF OLD.status = 'awaiting_approval' AND NEW.status NOT IN ('awaiting_approval', 'declined', 'expired', 'cancelled', 'failed') THEN
    IF NEW.approval_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.two_step_swaps t WHERE t.id = NEW.two_step_id AND t.user_id = NEW.user_id AND t.approval_id IS NOT NULL AND t.status IN ('approved', 'leg1', 'mid', 'leg2'))
       AND NOT EXISTS (SELECT 1 FROM public.wrapped_chains w WHERE w.id = NEW.wrapped_chain_id AND w.user_id = NEW.user_id AND w.approval_id IS NOT NULL AND w.status = 'approved'
                         AND w.amount_in = NEW.amount_in AND NEW.tsd_side = 'buy' AND lower(NEW.from_address) = w.pocket) THEN
      RAISE EXCEPTION 'This swap has not been approved';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

ALTER TABLE public.send_approvals DROP CONSTRAINT send_approvals_purpose_check;
ALTER TABLE public.send_approvals ADD CONSTRAINT send_approvals_purpose_check CHECK (purpose = ANY (ARRAY['trade_leg','p2p_release','swap_out','dex_swap','withdrawal','two_step','loan_collateral','loan_funding','loan_repay','order','relay_swap','hype_chain','wrapped_chain']));