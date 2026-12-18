-- Audit SI1 follow-up (Dec 18, 2026): replace a dead payment on a held exchange trade.
-- A signed TXC / ISK trade payment that the signed-coin fence closed as dead (one of its coins
-- was spent by another confirmed transaction) can never arrive. This rule lets a non-party admin
-- archive that dead evidence once, so the owing member can approve a fresh payment for the same
-- side through the normal fenced send. It never sends, signs or approves anything itself.
-- The chain proof (the named conflicting transaction spends the recorded coin with enough
-- confirmations; the old payment is unknown to Seeds' node) is read by the server beforehand.

CREATE TABLE public.trade_payment_replacements(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escrow_id uuid NOT NULL UNIQUE,
 trade_id uuid NOT NULL,
 leg text NOT NULL,
 chain text NOT NULL CHECK (chain IN ('txc','isk')),
 old_txid text NOT NULL CHECK (old_txid ~ '^[a-f0-9]{64}$'),
 old_raw text NOT NULL,
 old_sent_at timestamptz,
 old_sent_from text,
 old_claimed_at timestamptz,
 dead_reason text NOT NULL,
 conflict_txid text NOT NULL CHECK (conflict_txid ~ '^[a-f0-9]{64}$'),
 admin_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK (conflict_txid<>old_txid)
);
CREATE INDEX trade_payment_replacements_trade ON public.trade_payment_replacements(trade_id);
ALTER TABLE public.trade_payment_replacements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.trade_payment_replacements FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.trade_payment_replacements TO service_role;
COMMENT ON TABLE public.trade_payment_replacements IS 'Permanent record of a dead trade payment whose evidence was archived so the side could be paid again. One per trade side, ever. Written only by replace_dead_trade_payment.';

CREATE FUNCTION public.guard_trade_payment_replacements() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN RAISE EXCEPTION 'Payment replacement history is permanent'; END $$;
CREATE TRIGGER guard_trade_payment_replacements BEFORE UPDATE OR DELETE ON public.trade_payment_replacements FOR EACH ROW EXECUTE FUNCTION public.guard_trade_payment_replacements();
CREATE TRIGGER guard_trade_payment_replacements_truncate BEFORE TRUNCATE ON public.trade_payment_replacements FOR EACH STATEMENT EXECUTE FUNCTION public.guard_trade_payment_replacements();

CREATE FUNCTION public.replace_dead_trade_payment(_trade uuid,_token uuid,_escrow uuid,_admin uuid,_conflict_txid text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t public.trades%ROWTYPE; e public.escrows%ROWTYPE; f public.utxo_signed_transactions%ROWTYPE;
BEGIN
 IF _trade IS NULL OR _token IS NULL OR _escrow IS NULL OR _conflict_txid IS NULL OR _conflict_txid !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid replacement request'; END IF;
 IF _admin IS NULL OR NOT EXISTS (SELECT 1 FROM public.user_roles r JOIN public.profiles p ON p.id=r.user_id WHERE r.user_id=_admin AND r.role::text='admin' AND p.closed_at IS NULL) THEN
  RAISE EXCEPTION 'Only an admin can replace a dead payment';
 END IF;
 -- Same lock order as every settlement path: trade, then its escrows.
 SELECT * INTO t FROM public.trades WHERE id=_trade FOR UPDATE;
 IF NOT FOUND OR t.status::text<>'disputed' OR t.settle_started_at IS NULL THEN RAISE EXCEPTION 'Only a held trade can have a payment replaced'; END IF;
 IF t.issue_action_token IS DISTINCT FROM _token OR t.issue_action_until IS NULL OR t.issue_action_until<=now() THEN RAISE EXCEPTION 'Another team action is running on this trade'; END IF;
 IF _admin IS NOT DISTINCT FROM t.maker_id OR _admin IS NOT DISTINCT FROM t.taker_id THEN RAISE EXCEPTION 'An admin cannot replace a payment on their own trade'; END IF;
 PERFORM 1 FROM public.escrows WHERE trade_id=_trade ORDER BY id FOR UPDATE;
 IF (SELECT count(*) FROM public.escrows WHERE trade_id=_trade)<>2 THEN RAISE EXCEPTION 'This trade does not have exactly two sides'; END IF;
 SELECT * INTO e FROM public.escrows WHERE id=_escrow AND trade_id=_trade;
 IF NOT FOUND THEN RAISE EXCEPTION 'That side does not belong to this trade'; END IF;
 IF e.confirmed_at IS NOT NULL OR e.release_txid IS NULL OR e.sent_raw IS NULL OR e.sent_network IS NULL OR e.sent_network NOT IN ('txc','isk') THEN
  RAISE EXCEPTION 'This side has no unconfirmed TXC or ISK payment to replace';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public.escrows o WHERE o.trade_id=_trade AND o.id<>_escrow AND o.confirmed_at IS NOT NULL AND o.release_txid IS NOT NULL) THEN
  RAISE EXCEPTION 'The other side must be paid and confirmed first';
 END IF;
 IF EXISTS (SELECT 1 FROM public.trade_payment_replacements r WHERE r.escrow_id=_escrow) THEN RAISE EXCEPTION 'This side''s payment was already replaced once'; END IF;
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
 INSERT INTO public.trade_payment_replacements(escrow_id,trade_id,leg,chain,old_txid,old_raw,old_sent_at,old_sent_from,old_claimed_at,dead_reason,conflict_txid,admin_id)
  VALUES(_escrow,_trade,e.leg::text,e.sent_network,e.release_txid,e.sent_raw,e.sent_at,e.sent_from,e.claimed_at,f.dead_reason,_conflict_txid,_admin);
 UPDATE public.escrows SET release_txid=NULL,sent_raw=NULL,sent_at=NULL,sent_network=NULL,sent_from=NULL,sent_nonce=NULL,rebroadcast_at=NULL,claimed_at=NULL,
  status='awaiting_funding',funded_amount=0,confirmations=0 WHERE id=_escrow;
 INSERT INTO public.trade_events(trade_id,actor_id,event,detail)
  VALUES(_trade,_admin,'dead_payment_replaced',jsonb_build_object('leg',e.leg::text,'old_txid',e.release_txid,'conflict_txid',_conflict_txid));
 RETURN 'replaced';
END $$;
REVOKE ALL ON FUNCTION public.guard_trade_payment_replacements(), public.replace_dead_trade_payment(uuid,uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_dead_trade_payment(uuid,uuid,uuid,uuid,text) TO service_role;
COMMENT ON FUNCTION public.replace_dead_trade_payment(uuid,uuid,uuid,uuid,text) IS 'Audit SI1 follow-up: archives a fence-proved dead trade payment once so the owing member can approve a fresh one. Never sends or approves.';