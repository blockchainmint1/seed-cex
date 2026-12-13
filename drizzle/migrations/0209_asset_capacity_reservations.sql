-- Durable, source-bound spend capacity. A short fenced session covers each fresh
-- balance observation; the committed reservation then survives pending broadcasts.
CREATE TABLE public.asset_capacity_sessions (
  user_id uuid NOT NULL,
  asset text NOT NULL,
  source_address text NOT NULL,
  token uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, asset, source_address)
);
GRANT ALL ON public.asset_capacity_sessions TO service_role;
ALTER TABLE public.asset_capacity_sessions ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.asset_capacity_sessions IS 'Short fenced observation sessions. A balance read and its capacity commit share one token; expiry never releases a committed payment hold.';

CREATE TABLE public.asset_capacity_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  owner_kind text NOT NULL,
  owner_id uuid NOT NULL,
  phase text NOT NULL,
  asset text NOT NULL,
  source_address text NOT NULL,
  amount numeric NOT NULL CHECK (amount > 0),
  observed_balance numeric NOT NULL CHECK (observed_balance >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  release_reason text
);
GRANT ALL ON public.asset_capacity_holds TO service_role;
ALTER TABLE public.asset_capacity_holds ENABLE ROW LEVEL SECURITY;
CREATE UNIQUE INDEX asset_capacity_hold_phase_once ON public.asset_capacity_holds(owner_kind,owner_id,phase,asset,source_address) WHERE released_at IS NULL;
CREATE INDEX asset_capacity_active ON public.asset_capacity_holds(user_id,asset,source_address) WHERE released_at IS NULL;
CREATE INDEX asset_capacity_owner ON public.asset_capacity_holds(owner_kind,owner_id) WHERE released_at IS NULL;
COMMENT ON TABLE public.asset_capacity_holds IS 'Server-only exact-asset reservations. Signed, broadcast and ambiguous payments stay held until authoritative reconciliation.';

CREATE FUNCTION public.begin_asset_capacity(_user_id uuid,_asset text,_source_address text,_token uuid,_ttl_seconds integer DEFAULT 30)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF _user_id IS NULL OR _token IS NULL OR _asset IS NULL OR length(_asset)>180 OR _source_address IS NULL OR length(_source_address)>220
  OR _ttl_seconds IS NULL OR _ttl_seconds<1 OR _ttl_seconds>60 THEN RAISE EXCEPTION 'Invalid capacity observation'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('capacity:'||_user_id::text||':'||upper(_asset)||':'||_source_address));
 INSERT INTO public.asset_capacity_sessions(user_id,asset,source_address,token,expires_at)
 VALUES(_user_id,upper(_asset),_source_address,_token,clock_timestamp()+make_interval(secs=>_ttl_seconds))
 ON CONFLICT(user_id,asset,source_address) DO UPDATE SET token=EXCLUDED.token,expires_at=EXCLUDED.expires_at
 WHERE public.asset_capacity_sessions.expires_at<=clock_timestamp();
 RETURN EXISTS(SELECT 1 FROM public.asset_capacity_sessions s WHERE s.user_id=_user_id AND s.asset=upper(_asset) AND s.source_address=_source_address AND s.token=_token AND s.expires_at>clock_timestamp());
END $$;

CREATE FUNCTION public.abort_asset_capacity(_user_id uuid,_asset text,_source_address text,_token uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('capacity:'||_user_id::text||':'||upper(_asset)||':'||_source_address));
 DELETE FROM public.asset_capacity_sessions WHERE user_id=_user_id AND asset=upper(_asset) AND source_address=_source_address AND token=_token;
END $$;

CREATE FUNCTION public.acquire_asset_capacity(_user_id uuid,_owner_kind text,_owner_id uuid,_holds jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
 h RECORD; existing public.asset_capacity_holds; other numeric; own numeric; wanted numeric; result jsonb:='[]'::jsonb; had boolean; new_id uuid;
 _asset text; _address text; _phase text; _amount numeric; _balance numeric; _session uuid;
BEGIN
 IF _user_id IS NULL OR _owner_id IS NULL OR _owner_kind IS NULL OR _owner_kind!~'^[a-z_]+$'
  OR jsonb_typeof(_holds) IS DISTINCT FROM 'array' OR jsonb_array_length(_holds)<1 OR jsonb_array_length(_holds)>8 THEN RAISE EXCEPTION 'Invalid capacity reservation'; END IF;
 -- One lock order for every engine and every multi-asset bundle.
 FOR h IN SELECT value FROM jsonb_array_elements(_holds) ORDER BY upper(value->>'asset'),value->>'source_address' LOOP
  PERFORM pg_advisory_xact_lock(hashtext('capacity:'||_user_id::text||':'||upper(h.value->>'asset')||':'||(h.value->>'source_address')));
 END LOOP;
 FOR h IN SELECT value FROM jsonb_array_elements(_holds) LOOP
  _asset:=upper(h.value->>'asset'); _address:=h.value->>'source_address'; _phase:=h.value->>'phase';
  _amount:=(h.value->>'amount')::numeric; _balance:=(h.value->>'observed_balance')::numeric; _session:=(h.value->>'session')::uuid;
  IF _asset IS NULL OR length(_asset)>180 OR _address IS NULL OR length(_address)>220 OR _phase IS NULL OR _phase!~'^[a-z0-9_]+$'
   OR _amount IS NULL OR _amount<=0 OR _amount='NaN' OR _balance IS NULL OR _balance<0 OR _balance='NaN' OR _session IS NULL THEN RAISE EXCEPTION 'Invalid capacity terms'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.asset_capacity_sessions s WHERE s.user_id=_user_id AND s.asset=_asset AND s.source_address=_address AND s.token=_session AND s.expires_at>clock_timestamp()) THEN
   RAISE EXCEPTION 'Capacity observation expired; read the balance again';
  END IF;
  SELECT * INTO existing FROM public.asset_capacity_holds x WHERE x.user_id=_user_id AND x.owner_kind=_owner_kind AND x.owner_id=_owner_id
   AND x.phase=_phase AND x.asset=_asset AND x.source_address=_address AND x.released_at IS NULL FOR UPDATE;
  had:=FOUND;
  SELECT COALESCE(sum(x.amount),0) INTO other FROM public.asset_capacity_holds x WHERE x.user_id=_user_id AND x.asset=_asset AND x.source_address=_address
   AND x.released_at IS NULL AND NOT(x.owner_kind=_owner_kind AND x.owner_id=_owner_id);
  SELECT COALESCE(sum(x.amount),0) INTO own FROM public.asset_capacity_holds x WHERE x.user_id=_user_id AND x.asset=_asset AND x.source_address=_address
   AND x.released_at IS NULL AND x.owner_kind=_owner_kind AND x.owner_id=_owner_id AND x.id IS DISTINCT FROM existing.id;
  wanted:=own+_amount;
  IF had THEN wanted:=own+greatest(existing.amount,_amount); END IF;
  IF _balance<other+wanted THEN RAISE EXCEPTION 'Some % coins are already committed to another payment. Nothing was sent.',_asset; END IF;
  IF had THEN
   UPDATE public.asset_capacity_holds x SET amount=greatest(x.amount,_amount),observed_balance=_balance,updated_at=now() WHERE x.id=existing.id RETURNING x.id INTO new_id;
  ELSE
   INSERT INTO public.asset_capacity_holds(user_id,owner_kind,owner_id,phase,asset,source_address,amount,observed_balance)
   VALUES(_user_id,_owner_kind,_owner_id,_phase,_asset,_address,_amount,_balance) RETURNING id INTO new_id;
  END IF;
  result:=result||jsonb_build_array(new_id);
 END LOOP;
 DELETE FROM public.asset_capacity_sessions s WHERE s.user_id=_user_id AND EXISTS(
  SELECT 1 FROM jsonb_array_elements(_holds) elements WHERE upper(elements.value->>'asset')=s.asset AND elements.value->>'source_address'=s.source_address AND (elements.value->>'session')::uuid=s.token);
 RETURN result;
END $$;

CREATE FUNCTION public.release_asset_capacity(_owner_kind text,_owner_id uuid,_reason text,_phase text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE k RECORD;
BEGIN
 FOR k IN SELECT DISTINCT user_id,asset,source_address FROM public.asset_capacity_holds WHERE owner_kind=_owner_kind AND owner_id=_owner_id AND released_at IS NULL AND (_phase IS NULL OR phase=_phase) LOOP
  PERFORM pg_advisory_xact_lock(hashtext('capacity:'||k.user_id::text||':'||k.asset||':'||k.source_address));
  -- Invalidate any observer still reading a pre-release balance. Its commit must fail.
  DELETE FROM public.asset_capacity_sessions WHERE user_id=k.user_id AND asset=k.asset AND source_address=k.source_address;
  UPDATE public.asset_capacity_holds SET released_at=now(),release_reason=left(_reason,240),updated_at=now()
   WHERE owner_kind=_owner_kind AND owner_id=_owner_id AND user_id=k.user_id AND asset=k.asset AND source_address=k.source_address AND released_at IS NULL AND (_phase IS NULL OR phase=_phase);
 END LOOP;
END $$;

-- Route reconciliation may only shrink or retire existing claims. New/increased
-- claims require acquire_asset_capacity with a fresh fenced balance observation.
CREATE FUNCTION public.reconcile_tsd_route_capacity(_route_id uuid,_expected jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.tsd_routes; h public.asset_capacity_holds; e RECORD; expected jsonb; wanted numeric; found boolean;
BEGIN
 SELECT * INTO r FROM public.tsd_routes WHERE id=_route_id;
 IF NOT FOUND OR jsonb_typeof(_expected) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid route capacity reconciliation'; END IF;
 FOR h IN SELECT * FROM public.asset_capacity_holds WHERE owner_kind='tsd_route' AND owner_id=_route_id AND released_at IS NULL LOOP
  SELECT value,TRUE INTO expected,found FROM jsonb_array_elements(_expected) WHERE upper(value->>'asset')=h.asset AND value->>'source_address'=h.source_address AND value->>'phase'=h.phase LIMIT 1;
  IF NOT COALESCE(found,FALSE) THEN
   PERFORM public.release_asset_capacity('tsd_route',_route_id,'route finality reconciliation',h.phase);
  ELSE
   wanted:=(expected->>'amount')::numeric;
   IF wanted>h.amount THEN RAISE EXCEPTION 'Route capacity must be acquired before reconciliation'; END IF;
   IF wanted<h.amount THEN
    PERFORM pg_advisory_xact_lock(hashtext('capacity:'||h.user_id::text||':'||h.asset||':'||h.source_address));
    DELETE FROM public.asset_capacity_sessions WHERE user_id=h.user_id AND asset=h.asset AND source_address=h.source_address;
    UPDATE public.asset_capacity_holds SET amount=wanted,updated_at=now() WHERE id=h.id;
   END IF;
  END IF;
 END LOOP;
 FOR e IN SELECT value FROM jsonb_array_elements(_expected) LOOP
  IF (e.value->>'amount')::numeric>0 AND NOT EXISTS(SELECT 1 FROM public.asset_capacity_holds h WHERE h.owner_kind='tsd_route' AND h.owner_id=_route_id
   AND h.phase=e.value->>'phase' AND h.asset=upper(e.value->>'asset') AND h.source_address=e.value->>'source_address' AND h.released_at IS NULL) THEN
   RAISE EXCEPTION 'Route capacity is missing; acquire it before the next payment';
  END IF;
 END LOOP;
END $$;

CREATE FUNCTION public.swap_send_capacity_release() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.status IN ('done','refunded') OR (NEW.status='failed' AND NEW.txid IS NULL AND NEW.approve_txid IS NULL AND NEW.reset_txid IS NULL
  AND NOT EXISTS(SELECT 1 FROM public.swap_payment_evidence e WHERE e.swap_id=NEW.id)) THEN PERFORM public.release_asset_capacity('swap_send',NEW.id,'swap terminal outcome'); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER swap_send_capacity_release AFTER UPDATE OF status ON public.swap_sends FOR EACH ROW EXECUTE FUNCTION public.swap_send_capacity_release();

CREATE FUNCTION public.withdrawal_capacity_release() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.status IN ('confirmed','cancelled') OR (NEW.status='failed' AND (NEW.txid IS NULL OR COALESCE(NEW.confirmations,0)>=1)) THEN PERFORM public.release_asset_capacity('withdrawal',NEW.id,'withdrawal final outcome'); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER withdrawal_capacity_release AFTER UPDATE OF status ON public.pocket_withdrawals FOR EACH ROW EXECUTE FUNCTION public.withdrawal_capacity_release();

CREATE FUNCTION public.dex_capacity_release() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.status IN ('done','declined','expired','cancelled','kept_usdc') OR (NEW.status='failed' AND NEW.swap_txid IS NULL) THEN PERFORM public.release_asset_capacity('dex_swap',NEW.id,'pool final outcome'); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER dex_capacity_release AFTER UPDATE OF status ON public.dex_swaps FOR EACH ROW EXECUTE FUNCTION public.dex_capacity_release();

CREATE FUNCTION public.relay_capacity_release() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.status IN ('done','refunded','declined','expired','cancelled') OR (NEW.status='failed' AND NEW.deposit_txid IS NULL) THEN PERFORM public.release_asset_capacity('relay_swap',NEW.id,'Relay final outcome'); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER relay_capacity_release AFTER UPDATE OF status ON public.relay_swaps FOR EACH ROW EXECUTE FUNCTION public.relay_capacity_release();

CREATE FUNCTION public.escrow_capacity_release() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NEW.confirmed_at IS NOT NULL AND OLD.confirmed_at IS NULL THEN PERFORM public.release_asset_capacity('escrow',NEW.id,'settlement confirmed'); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER escrow_capacity_release AFTER UPDATE OF confirmed_at ON public.escrows FOR EACH ROW EXECUTE FUNCTION public.escrow_capacity_release();

REVOKE ALL ON FUNCTION public.begin_asset_capacity(uuid,text,text,uuid,integer),public.abort_asset_capacity(uuid,text,text,uuid),public.acquire_asset_capacity(uuid,text,uuid,jsonb),public.release_asset_capacity(text,uuid,text,text),public.reconcile_tsd_route_capacity(uuid,jsonb),public.swap_send_capacity_release(),public.withdrawal_capacity_release(),public.dex_capacity_release(),public.relay_capacity_release(),public.escrow_capacity_release() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.begin_asset_capacity(uuid,text,text,uuid,integer),public.abort_asset_capacity(uuid,text,text,uuid),public.acquire_asset_capacity(uuid,text,uuid,jsonb),public.release_asset_capacity(text,uuid,text,text),public.reconcile_tsd_route_capacity(uuid,jsonb) TO service_role;

-- Adopt existing unresolved payment liabilities without changing their operation rows.
INSERT INTO public.asset_capacity_holds(user_id,owner_kind,owner_id,phase,asset,source_address,amount,observed_balance)
 SELECT s.user_id,'swap_send',s.id,'input',upper(s.from_asset),s.from_address,s.amount_in,s.amount_in FROM public.swap_sends s
 WHERE s.status IN ('signing','sent','unknown') ON CONFLICT DO NOTHING;
INSERT INTO public.asset_capacity_holds(user_id,owner_kind,owner_id,phase,asset,source_address,amount,observed_balance)
 SELECT a.user_id,'escrow',e.id,'input',upper(CASE e.leg WHEN 'tsd' THEN 'TSD' WHEN 'txc' THEN 'TXC' WHEN 'isk' THEN 'ISK' WHEN 'ltc' THEN 'LTC.LTC'
   WHEN 'usdc' THEN CASE WHEN e.sent_network='ethereum' THEN 'ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48' ELSE '' END ELSE '' END),e.sent_from,
   COALESCE(NULLIF(e.funded_amount,0),e.expected_amount),COALESCE(NULLIF(e.funded_amount,0),e.expected_amount)
 FROM public.escrows e JOIN public.send_approvals a ON a.ref_id=e.trade_id AND a.leg=e.leg::text AND a.txid=e.release_txid
 WHERE e.release_txid IS NOT NULL AND e.confirmed_at IS NULL AND e.sent_from IS NOT NULL
   AND e.leg::text IN ('tsd','txc','isk','ltc','usdc') AND (e.leg::text<>'usdc' OR e.sent_network='ethereum')
 ON CONFLICT DO NOTHING;
