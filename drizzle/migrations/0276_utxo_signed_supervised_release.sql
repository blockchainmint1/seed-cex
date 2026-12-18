-- Audit SI3 (Dec 18, 2026): supervised release of coins held by a signed TXC / ISK payment
-- that no node will ever accept. Never automatic: a named admin who does not own any of the
-- held coins, a refusal reason from the fixed permanent list, and the payment is closed as
-- dead so its bytes are refused forever. The chain proof (node does not know the payment,
-- node refuses its bytes, every held coin still unspent in a block) is read by the server
-- from Seeds' own node before this is called; the sweep never calls it.
CREATE FUNCTION public.release_refused_utxo_signed_tx(_chain text,_txid text,_admin uuid,_reason text,_owners uuid[]) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t public.utxo_signed_transactions;
BEGIN
 IF _chain IS NULL OR _chain NOT IN ('txc','isk') THEN RAISE EXCEPTION 'A supervised release needs a Seeds node for this coin'; END IF;
 IF _admin IS NULL OR NOT EXISTS (SELECT 1 FROM public.user_roles r JOIN public.profiles p ON p.id=r.user_id WHERE r.user_id=_admin AND r.role='admin' AND p.closed_at IS NULL) THEN
  RAISE EXCEPTION 'Only an admin can release held coins';
 END IF;
 IF _owners IS NULL THEN RAISE EXCEPTION 'The owners of the held coins must be named'; END IF;
 IF _admin=ANY(_owners) THEN RAISE EXCEPTION 'An admin cannot release coins held from their own pocket'; END IF;
 IF _reason IS NULL OR _reason !~ '^(min relay fee not met|dust|tx-size|tx-size-small|scriptsig-size|scriptsig-not-pushonly|scriptpubkey|bare-multisig|multi-op-return|version|bad-txns-too-many-sigops|bad-txns-vin-empty|bad-txns-vout-empty|bad-txns-oversize|bad-txns-vout-negative|bad-txns-vout-toolarge|bad-txns-txouttotal-toolarge|bad-txns-inputs-duplicate|bad-txns-in-belowout|bad-txns-inputvalues-outofrange|bad-txns-nonstandard-inputs|mandatory-script-verify-flag-failed|non-mandatory-script-verify-flag)$' THEN
  RAISE EXCEPTION 'Not a permanent refusal';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('utxo-payment:'||_chain||':'||_txid,0));
 SELECT * INTO t FROM public.utxo_signed_transactions WHERE chain=_chain AND txid=_txid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unknown signed payment'; END IF;
 IF t.confirmed_at IS NOT NULL THEN RAISE EXCEPTION 'This payment is confirmed; its coins are spent'; END IF;
 IF t.dead_at IS NOT NULL THEN RETURN 'dead'; END IF;
 UPDATE public.utxo_signed_transactions SET dead_at=now(), checked_at=now(), dead_reason='released:'||_admin||':'||_reason WHERE chain=_chain AND txid=_txid;
 UPDATE public.utxo_signed_inputs SET released_at=now() WHERE chain=_chain AND txid=_txid AND released_at IS NULL;
 RETURN 'released';
END $$;
REVOKE ALL ON FUNCTION public.release_refused_utxo_signed_tx(text,text,uuid,text,uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_refused_utxo_signed_tx(text,text,uuid,text,uuid[]) TO service_role;
