ALTER TABLE public.hme_links
  ADD COLUMN spend_expires_at timestamptz,
  ADD COLUMN spend_expired_at timestamptz,
  ADD COLUMN spend_expiry_alerted_at timestamptz;

COMMENT ON COLUMN public.hme_links.spend_expires_at IS 'Member-chosen time when Seeds erases its spending key for this link (NULL = never). Extended by the member on Seeds or by a signed Telegram tap.';
COMMENT ON COLUMN public.hme_links.spend_expired_at IS 'When spending access ended by expiry: key erased, link stays active as view-only. Write-once.';
COMMENT ON COLUMN public.hme_links.spend_expiry_alerted_at IS 'When the member was last reminded about the current spend_expires_at; cleared whenever that time changes.';

CREATE INDEX hme_links_spend_expiry_idx ON public.hme_links (spend_expires_at)
  WHERE status = 'active' AND key_ciphertext IS NOT NULL AND spend_expires_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.hme_links_keep_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Wallet link history is permanent; links are revoked, never deleted';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.mode IS DISTINCT FROM OLD.mode
     OR NEW.account IS DISTINCT FROM OLD.account OR NEW.paths IS DISTINCT FROM OLD.paths
     OR NEW.identity_address IS DISTINCT FROM OLD.identity_address OR NEW.xpubs IS DISTINCT FROM OLD.xpubs
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.source IS DISTINCT FROM OLD.source
     OR (OLD.key_kind IS NOT NULL AND NEW.key_kind IS DISTINCT FROM OLD.key_kind)
     OR (OLD.vault_fingerprint IS NOT NULL AND NEW.vault_fingerprint IS DISTINCT FROM OLD.vault_fingerprint) THEN
    RAISE EXCEPTION 'Wallet link details are permanent';
  END IF;
  IF NEW.key_ciphertext IS DISTINCT FROM OLD.key_ciphertext AND NEW.key_ciphertext IS NOT NULL THEN
    IF NOT COALESCE(
         current_setting('seeds.pocket_rewrap', true) = 'on'
         AND OLD.key_ciphertext IS NOT NULL
         AND left(OLD.key_ciphertext, 5) <> 'kms1.'
         AND left(NEW.key_ciphertext, 5) = 'kms1.', false) THEN
      RAISE EXCEPTION 'A stored trading key can only be erased, never replaced';
    END IF;
  END IF;
  IF OLD.status = 'revoked' AND (NEW.status IS DISTINCT FROM OLD.status
       OR NEW.revoked_at IS DISTINCT FROM OLD.revoked_at OR NEW.revoked_by IS DISTINCT FROM OLD.revoked_by) THEN
    RAISE EXCEPTION 'A revoked link stays revoked';
  END IF;
  IF NEW.status = 'revoked' AND NEW.revoked_at IS NULL THEN
    RAISE EXCEPTION 'A revoked link needs its revoke time';
  END IF;
  -- Member-chosen spending-access expiry (spend-expiry.ts).
  IF OLD.spend_expired_at IS NOT NULL AND NEW.spend_expired_at IS DISTINCT FROM OLD.spend_expired_at THEN
    RAISE EXCEPTION 'Ended spending access stays ended; link the wallet again';
  END IF;
  IF NEW.spend_expired_at IS NOT NULL AND NEW.key_ciphertext IS NOT NULL THEN
    RAISE EXCEPTION 'Spending access can only end by erasing the key';
  END IF;
  IF NEW.spend_expired_at IS DISTINCT FROM OLD.spend_expired_at AND NEW.spend_expired_at IS NOT NULL
     AND (OLD.spend_expires_at IS NULL OR OLD.spend_expires_at > now()) THEN
    RAISE EXCEPTION 'Spending access cannot end before its chosen time';
  END IF;
  IF NEW.spend_expires_at IS DISTINCT FROM OLD.spend_expires_at THEN
    IF OLD.status <> 'active' OR OLD.key_ciphertext IS NULL OR NEW.key_ciphertext IS NULL OR NEW.status <> 'active' THEN
      RAISE EXCEPTION 'Only a live link with its key can have its spending access scheduled';
    END IF;
    IF NEW.spend_expires_at IS NOT NULL AND NEW.spend_expires_at > now() + interval '366 days' THEN
      RAISE EXCEPTION 'Spending access can be scheduled at most a year ahead';
    END IF;
  END IF;
  RETURN NEW;
END $function$;

ALTER TABLE public.orders DROP CONSTRAINT orders_cancel_reason_known;
ALTER TABLE public.orders ADD CONSTRAINT orders_cancel_reason_known CHECK (
  cancel_reason IS NULL OR cancel_reason = ANY (ARRAY['coins_left_pocket'::text, 'reapprove_needed'::text, 'approval_ended'::text, 'link_moved'::text, 'account_closed'::text, 'spend_access_ended'::text])
);