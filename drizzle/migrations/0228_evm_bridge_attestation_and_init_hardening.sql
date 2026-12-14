ALTER TABLE public.evm_bridge_transfers ADD COLUMN attested_message text;
ALTER TABLE public.evm_bridge_transfers ALTER COLUMN status SET DEFAULT 'initializing';
ALTER TABLE public.evm_bridge_transfers DROP CONSTRAINT evm_bridge_transfers_status_check;
ALTER TABLE public.evm_bridge_transfers ADD CONSTRAINT evm_bridge_transfers_status_check CHECK(status IN ('initializing','awaiting_approval','approved','ready','origin_sent','attesting','destination_ready','destination_sent','tracking','needs_review','done','failed','declined','expired','cancelled'));

CREATE OR REPLACE FUNCTION public.evm_bridge_transfers_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Bridge transfer records are permanent'; END IF;
 IF OLD.status IN ('done','failed','declined','expired','cancelled') AND NEW.status IS DISTINCT FROM OLD.status THEN RAISE EXCEPTION 'A final bridge transfer cannot reopen'; END IF;
 IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.link_id IS DISTINCT FROM OLD.link_id OR NEW.provider IS DISTINCT FROM OLD.provider OR NEW.tool IS DISTINCT FROM OLD.tool
  OR NEW.origin_network IS DISTINCT FROM OLD.origin_network OR NEW.destination_network IS DISTINCT FROM OLD.destination_network OR NEW.token_in IS DISTINCT FROM OLD.token_in OR NEW.token_out IS DISTINCT FROM OLD.token_out OR NEW.from_address IS DISTINCT FROM OLD.from_address
  OR NEW.amount_in IS DISTINCT FROM OLD.amount_in OR NEW.amount_in_units IS DISTINCT FROM OLD.amount_in_units OR NEW.expected_out_units IS DISTINCT FROM OLD.expected_out_units OR NEW.min_out_units IS DISTINCT FROM OLD.min_out_units
  OR NEW.shown_out IS DISTINCT FROM OLD.shown_out OR NEW.amount_usd IS DISTINCT FROM OLD.amount_usd OR NEW.terms IS DISTINCT FROM OLD.terms OR NEW.terms_hash IS DISTINCT FROM OLD.terms_hash OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN RAISE EXCEPTION 'Approved bridge terms cannot change'; END IF;
 IF (OLD.approval_id IS NOT NULL AND NEW.approval_id IS DISTINCT FROM OLD.approval_id) OR (OLD.message IS NOT NULL AND NEW.message IS DISTINCT FROM OLD.message)
  OR (OLD.attested_message IS NOT NULL AND NEW.attested_message IS DISTINCT FROM OLD.attested_message) OR (OLD.attestation IS NOT NULL AND NEW.attestation IS DISTINCT FROM OLD.attestation)
  OR (OLD.payout_txid IS NOT NULL AND NEW.payout_txid IS DISTINCT FROM OLD.payout_txid) OR (OLD.payout_units IS NOT NULL AND NEW.payout_units IS DISTINCT FROM OLD.payout_units) THEN RAISE EXCEPTION 'Bridge evidence cannot change'; END IF;
 IF NEW.status IN ('failed','declined','expired','cancelled') AND EXISTS(SELECT 1 FROM public.evm_bridge_payment_evidence e WHERE e.transfer_id=OLD.id AND e.kind IN ('origin','destination')) THEN RAISE EXCEPTION 'A signed origin or destination payment cannot have an unsigned terminal outcome'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.assert_evm_sign_lock(_key text,_token uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN RETURN EXISTS(SELECT 1 FROM public.evm_sign_locks WHERE lock_key=_key AND token=_token AND expires_at>clock_timestamp()); END $$;
REVOKE ALL ON FUNCTION public.assert_evm_sign_lock(text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.assert_evm_sign_lock(text,uuid) TO service_role;
