-- Audit DN1 follow-up (Dec 19, 2026; design accepted in auditor report 16): close an unpayable trade.
-- A held exchange trade whose owed native TXC / ISK amount is below the network's dust floor can
-- never be paid: every node refuses the output. With the other side confirmed and the old signed
-- payment proved dead by the signed-coin fence, a non-party admin may close the trade once.
-- Nothing is sent, signed or approved; the paid side is left untouched; the trade ends in
-- 'arbitrated' (closed by a team ruling, not settled), which no settlement or issue path picks up.
-- The preconditions are those of replace_dead_trade_payment (0277), plus the floor test below.

-- Keep in step with NODE_DUST_FLOOR_UNITS in src/lib/utxo/dust.ts (checked by dust.test.ts).
CREATE FUNCTION public.trade_dust_floor_units(_leg text) RETURNS integer LANGUAGE sql IMMUTABLE SET search_path=public AS $$
 SELECT CASE _leg WHEN 'txc' THEN 5460 WHEN 'isk' THEN 5460 END
$$;

CREATE TABLE public.trade_unpayable_closures(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 trade_id uuid NOT NULL UNIQUE,
 escrow_id uuid NOT NULL UNIQUE,
 leg text NOT NULL CHECK (leg IN ('txc','isk')),
 chain text NOT NULL CHECK (chain IN ('txc','isk')),
 owed_amount numeric NOT NULL,
 owed_units bigint NOT NULL CHECK (owed_units>0),
 floor_units integer NOT NULL,
 old_txid text NOT NULL CHECK (old_txid ~ '^[a-f0-9]{64}$'),
 old_raw text NOT NULL,
 old_sent_at timestamptz,
 old_sent_from text,
 old_claimed_at timestamptz,
 dead_reason text NOT NULL,
 conflict_txid text NOT NULL CHECK (conflict_txid ~ '^[a-f0-9]{64}$'),
 paid_escrow_id uuid NOT NULL,
 paid_leg text NOT NULL,
 paid_txid text NOT NULL,
 admin_id uuid NOT NULL,
 owner_approval text NOT NULL CHECK (length(btrim(owner_approval)) BETWEEN 10 AND 500),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK (owed_units<floor_units),
 CHECK (conflict_txid<>old_txid),
 CHECK (leg=chain)
);
ALTER TABLE public.trade_unpayable_closures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.trade_unpayable_closures FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.trade_unpayable_closures TO service_role;
COMMENT ON TABLE public.trade_unpayable_closures IS 'Permanent record of a held trade closed because its owed TXC/ISK amount is below the network dust floor. One per trade, ever. Written only by close_unpayable_trade.';

CREATE FUNCTION public.guard_trade_unpayable_closures() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN RAISE EXCEPTION 'Unpayable-trade closure history is permanent'; END $$;
CREATE TRIGGER guard_trade_unpayable_closures BEFORE UPDATE OR DELETE ON public.trade_unpayable_closures FOR EACH ROW EXECUTE FUNCTION public.guard_trade_unpayable_closures();
CREATE TRIGGER guard_trade_unpayable_closures_truncate BEFORE TRUNCATE ON public.trade_unpayable_closures FOR EACH STATEMENT EXECUTE FUNCTION public.guard_trade_unpayable_closures();

CREATE FUNCTION public.close_unpayable_trade(_trade uuid,_token uuid,_escrow uuid,_admin uuid,_conflict_txid text,_owner_approval text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t public.trades%ROWTYPE; e public.escrows%ROWTYPE; o public.escrows%ROWTYPE; f public.utxo_signed_transactions%ROWTYPE;
 floor_units integer; owed_units bigint;
BEGIN
 IF _trade IS NULL OR _token IS NULL OR _escrow IS NULL OR _conflict_txid IS NULL OR _conflict_txid !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid closure request'; END IF;
 IF _owner_approval IS NULL OR length(btrim(_owner_approval)) NOT BETWEEN 10 AND 500 THEN RAISE EXCEPTION 'The owner''s approval must be recorded'; END IF;
 IF _admin IS NULL OR NOT EXISTS (SELECT 1 FROM public.user_roles r JOIN public.profiles p ON p.id=r.user_id WHERE r.user_id=_admin AND r.role::text='admin' AND p.closed_at IS NULL) THEN
  RAISE EXCEPTION 'Only an admin can close an unpayable trade';
 END IF;
 -- Same lock order as every settlement path: trade, then its escrows.
 SELECT * INTO t FROM public.trades WHERE id=_trade FOR UPDATE;
 IF NOT FOUND OR t.status::text<>'disputed' OR t.settle_started_at IS NULL THEN RAISE EXCEPTION 'Only a held trade can be closed as unpayable'; END IF;
 IF t.issue_action_token IS DISTINCT FROM _token OR t.issue_action_until IS NULL OR t.issue_action_until<=now() THEN RAISE EXCEPTION 'Another team action is running on this trade'; END IF;
 IF _admin IS NOT DISTINCT FROM t.maker_id OR _admin IS NOT DISTINCT FROM t.taker_id THEN RAISE EXCEPTION 'An admin cannot close their own trade'; END IF;
 PERFORM 1 FROM public.escrows WHERE trade_id=_trade ORDER BY id FOR UPDATE;
 IF (SELECT count(*) FROM public.escrows WHERE trade_id=_trade)<>2 THEN RAISE EXCEPTION 'This trade does not have exactly two sides'; END IF;
 SELECT * INTO e FROM public.escrows WHERE id=_escrow AND trade_id=_trade;
 IF NOT FOUND THEN RAISE EXCEPTION 'That side does not belong to this trade'; END IF;
 IF e.confirmed_at IS NOT NULL OR e.release_txid IS NULL OR e.sent_raw IS NULL OR e.sent_network IS NULL OR e.sent_network NOT IN ('txc','isk') THEN
  RAISE EXCEPTION 'This side has no unconfirmed TXC or ISK payment';
 END IF;
 SELECT * INTO o FROM public.escrows x WHERE x.trade_id=_trade AND x.id<>_escrow AND x.confirmed_at IS NOT NULL AND x.release_txid IS NOT NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'The other side must be paid and confirmed first'; END IF;
 IF EXISTS (SELECT 1 FROM public.trade_payment_replacements r WHERE r.escrow_id=_escrow) THEN RAISE EXCEPTION 'This side''s payment was already replaced once'; END IF;
 IF EXISTS (SELECT 1 FROM public.trade_unpayable_closures c WHERE c.trade_id=_trade OR c.escrow_id=_escrow) THEN RAISE EXCEPTION 'This trade was already closed as unpayable'; END IF;
 -- The floor test (auditor condition 1 and 6): only a native TXC / ISK amount the network can never
 -- carry. The amount must also be the one the trade's own immutable terms give for a side.
 floor_units := public.trade_dust_floor_units(e.leg::text);
 IF floor_units IS NULL OR e.sent_network IS DISTINCT FROM e.leg::text THEN RAISE EXCEPTION 'Only a native TXC or ISK side can be closed as unpayable'; END IF;
 IF e.expected_amount IS NULL OR e.expected_amount<=0 THEN RAISE EXCEPTION 'The owed amount is not recorded'; END IF;
 owed_units := round(e.expected_amount*100000000);
 IF owed_units IS DISTINCT FROM round(t.amount*100000000)::bigint AND owed_units IS DISTINCT FROM round(t.amount*t.price*100000000)::bigint THEN
  RAISE EXCEPTION 'The owed amount does not match the trade''s terms';
 END IF;
 IF owed_units<=0 OR owed_units>=floor_units THEN RAISE EXCEPTION 'The owed amount can still be paid, so this trade cannot be closed as unpayable'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('utxo-payment:'||e.sent_network||':'||e.release_txid,0));
 SELECT * INTO f FROM public.utxo_signed_transactions WHERE chain=e.sent_network AND txid=e.release_txid FOR UPDATE;
 IF NOT FOUND OR f.raw<>lower(e.sent_raw) THEN RAISE EXCEPTION 'This payment is not in the signed-coin record'; END IF;
 IF f.confirmed_at IS NOT NULL OR f.dead_at IS NULL OR f.dead_reason IS NULL OR f.dead_reason !~ '^conflict:[a-f0-9]{64}:[0-9]+$' THEN
  RAISE EXCEPTION 'This payment is not proved dead by a confirmed conflicting spend';
 END IF;
 IF _conflict_txid=e.release_txid THEN RAISE EXCEPTION 'The conflicting transaction cannot be the dead payment itself'; END IF;
 -- No other payment, live or unresolved, may exist for this side.
 IF EXISTS (SELECT 1 FROM public.send_approvals a WHERE a.purpose='trade_leg' AND a.ref_id=_trade AND a.leg=e.leg::text
   AND (a.status IN ('pending','approved') OR (a.status='used' AND a.txid IS NULL AND a.error IS NULL) OR (a.txid IS NOT NULL AND a.txid<>e.release_txid))) THEN
  RAISE EXCEPTION 'Another approval or payment exists for this side';
 END IF;
 INSERT INTO public.trade_unpayable_closures(trade_id,escrow_id,leg,chain,owed_amount,owed_units,floor_units,old_txid,old_raw,old_sent_at,old_sent_from,old_claimed_at,dead_reason,conflict_txid,paid_escrow_id,paid_leg,paid_txid,admin_id,owner_approval)
  VALUES(_trade,_escrow,e.leg::text,e.sent_network,e.expected_amount,owed_units,floor_units,e.release_txid,e.sent_raw,e.sent_at,e.sent_from,e.claimed_at,f.dead_reason,_conflict_txid,o.id,o.leg::text,o.release_txid,_admin,btrim(_owner_approval));
 -- The owed side ends unfunded with no payment reference, so nothing can try to pay or confirm it again.
 UPDATE public.escrows SET release_txid=NULL,sent_raw=NULL,sent_at=NULL,sent_network=NULL,sent_from=NULL,sent_nonce=NULL,rebroadcast_at=NULL,claimed_at=NULL,
  status='awaiting_funding',funded_amount=0,confirmations=0 WHERE id=_escrow;
 -- The existing release path; the paid side's holds were released when it confirmed.
 PERFORM public.release_asset_capacity('escrow',_escrow,'Trade closed as unpayable: owed amount below the network minimum');
 UPDATE public.trades SET status='arbitrated',issue_action_token=NULL,issue_action_until=NULL WHERE id=_trade;
 INSERT INTO public.trade_events(trade_id,actor_id,event,detail)
  VALUES(_trade,_admin,'closed_unpayable',jsonb_build_object('leg',e.leg::text,'owed_amount',e.expected_amount::text,'floor_units',floor_units,'old_txid',e.release_txid,'conflict_txid',_conflict_txid,
   'body','Closed by the Seeds team: the amount still owed is smaller than the network can carry, so it can never be sent. Nothing further was sent.'));
 INSERT INTO public.trade_issue_causes(trade_id,auto_cause,cause,lesson,confirmed_by,confirmed_at,updated_at)
  VALUES(_trade,'below_network_minimum','below_network_minimum','Matched before the Dec 12, 2026 order minimum; the owed amount is below the network dust floor. Closed as unpayable.',_admin,now(),now())
  ON CONFLICT (trade_id) DO UPDATE SET cause=EXCLUDED.cause,lesson=EXCLUDED.lesson,confirmed_by=EXCLUDED.confirmed_by,confirmed_at=EXCLUDED.confirmed_at,updated_at=EXCLUDED.updated_at;
 RETURN 'closed';
END $$;
REVOKE ALL ON FUNCTION public.guard_trade_unpayable_closures(), public.close_unpayable_trade(uuid,uuid,uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_unpayable_trade(uuid,uuid,uuid,uuid,text,text) TO service_role;
COMMENT ON FUNCTION public.close_unpayable_trade(uuid,uuid,uuid,uuid,text,text) IS 'Audit DN1 follow-up: closes a held trade whose owed TXC/ISK amount is below the network dust floor and whose old payment the fence proved dead. Never sends or approves. One use per trade.';
