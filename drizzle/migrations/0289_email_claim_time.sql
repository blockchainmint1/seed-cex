-- When each email was picked up for sending (audit SEEDS-017, round 4).
--
-- A line is "sending" from the moment a batch picks it up until the mail service answers. The
-- archive may call a line cut off only when that pick-up is 15 minutes old. Until now there was no
-- pick-up time, so the age of the whole send stood in for it, and an email picked up a second ago
-- from an old send could be marked as not sent while it was going out.

ALTER TABLE public.email_messages ADD COLUMN claimed_at timestamptz;

-- Lines already "sending" when this runs were picked up at an unknown time: their 15 minutes start now.
UPDATE public.email_messages SET claimed_at = now() WHERE status = 'sending';

-- From here on a line can't be "sending" without a pick-up time.
ALTER TABLE public.email_messages ADD CONSTRAINT email_messages_sending_has_claim_time
  CHECK (status <> 'sending' OR claimed_at IS NOT NULL);

-- Hands out the next unsent emails of one send, so two presses of Send can never email the same
-- person twice. Now also records when.
CREATE OR REPLACE FUNCTION public.claim_email_batch(_campaign uuid, _n integer)
RETURNS SETOF public.email_messages
LANGUAGE sql
SET search_path = public
AS $$
  UPDATE public.email_messages m SET status = 'sending', claimed_at = clock_timestamp()
  WHERE m.id IN (
    SELECT id FROM public.email_messages
    WHERE campaign_id = _campaign AND status = 'queued'
    ORDER BY created_at, id
    LIMIT least(greatest(_n, 1), 100)
    FOR UPDATE SKIP LOCKED
  )
  RETURNING m.*;
$$;
REVOKE ALL ON FUNCTION public.claim_email_batch(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_email_batch(uuid, integer) TO service_role;

-- Marks as not sent the lines of one send that were picked up 15 or more minutes ago and never
-- finished. Lines picked up more recently are left alone, whatever the age of the send. The clock
-- is the database's, the same one that recorded the pick-up. Returns how many lines changed.
CREATE FUNCTION public.mark_stale_email_sends(_campaign uuid, _note text)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  _n integer;
BEGIN
  UPDATE public.email_messages SET status = 'failed', note = _note
  WHERE campaign_id = _campaign AND status = 'sending'
    AND claimed_at <= clock_timestamp() - interval '15 minutes';
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_stale_email_sends(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_stale_email_sends(uuid, text) TO service_role;
