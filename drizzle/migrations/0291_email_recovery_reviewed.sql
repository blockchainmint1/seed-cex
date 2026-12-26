-- Recovery acts only on the emails the admin looked at, a late confirmation is reconciled in one
-- transaction, and the summary tells failures apart from emails whose outcome is not known
-- (audit SEEDS-020, round 6).

-- 1. The two recovery functions of migrations 0289 and 0290 chose their lines when they ran: every
--    line of the send that was old enough at that moment. An email that crossed 15 minutes after
--    the admin loaded the page was changed too, although the page had offered one. They are replaced
--    by one function that takes the reviewed lines, each with the pick-up time the admin saw.
DROP FUNCTION public.mark_stale_email_sends(uuid, text);
DROP FUNCTION public.record_stale_email_sent(uuid, uuid, text);

-- Changes exactly the reviewed lines to 'sent' or 'failed', or nothing at all. A line counts only if
-- it is still "sending", still has the pick-up time the admin saw, and was picked up 15 or more
-- minutes ago by the database clock. If any reviewed line no longer does, the call raises and no
-- line changes: the admin's picture was out of date and must be looked at again.
CREATE FUNCTION public.resolve_reviewed_email_sends(_campaign uuid, _lines jsonb, _outcome text, _note text)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  _want integer;
  _got integer;
BEGIN
  IF _outcome NOT IN ('sent', 'failed') THEN
    RAISE EXCEPTION 'A cut-off email can be recorded as sent or as failed only';
  END IF;
  IF _lines IS NULL OR jsonb_typeof(_lines) <> 'array' OR jsonb_array_length(_lines) = 0 THEN
    RAISE EXCEPTION 'No emails were chosen';
  END IF;
  SELECT count(DISTINCT r.id) INTO _want FROM jsonb_to_recordset(_lines) AS r(id uuid, claimed_at timestamptz);

  UPDATE public.email_messages m
  SET status = _outcome, note = _note, sent_at = CASE WHEN _outcome = 'sent' THEN m.claimed_at END
  FROM (SELECT DISTINCT r.id, r.claimed_at FROM jsonb_to_recordset(_lines) AS r(id uuid, claimed_at timestamptz)) AS reviewed
  WHERE m.id = reviewed.id AND m.campaign_id = _campaign AND m.status = 'sending'
    AND m.claimed_at = reviewed.claimed_at
    AND m.claimed_at <= clock_timestamp() - interval '15 minutes';
  GET DIAGNOSTICS _got = ROW_COUNT;

  IF _got <> _want THEN
    RAISE EXCEPTION 'Reviewed emails changed: % of % are still cut off as reviewed', _got, _want;
  END IF;
  RETURN _got;
END;
$$;
REVOKE ALL ON FUNCTION public.resolve_reviewed_email_sends(uuid, jsonb, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_reviewed_email_sends(uuid, jsonb, text, text) TO service_role;

-- 2. The mail service accepted an email, and its line has meanwhile been marked "not sent". Putting
--    the success back can collide with a newer send that now holds the same member (the one-live-line
--    rule of migration 0290). Everything is decided here in one transaction, and every answer names
--    what is now stored:
--      recorded                        the line is sent; nothing else was involved
--      recorded_replacement_cancelled  the line is sent, and the newer send's WAITING line for this
--                                      member was cancelled, so no second copy goes out
--      recorded_duplicate              a newer send has already emailed, or is emailing, this member;
--                                      both are shown as sent, because both went out
--      newer_send_in_flight            a newer send is emailing this member right now; nothing changed,
--                                      and the caller asks again once that email has finished
--      conflict                        the line is in a state this can't explain; nothing changed
--    Only the three "recorded" answers mean the line is stored as sent. Asking again gives the same
--    answer and changes nothing more.
CREATE FUNCTION public.restore_accepted_email(_line uuid, _reference text, _marked_note text, _cancel_note text, _duplicate_note text)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  l public.email_messages;
  o public.email_messages;
BEGIN
  SELECT * INTO l FROM public.email_messages WHERE id = _line FOR UPDATE;
  IF NOT FOUND THEN RETURN 'conflict'; END IF;

  IF l.status = 'sent' AND l.ses_message_id = _reference THEN
    IF l.note = _duplicate_note THEN RETURN 'recorded_duplicate'; END IF;
    IF l.notice_key IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.email_messages c
      WHERE c.notice_key = l.notice_key AND c.user_id = l.user_id AND c.id <> l.id AND c.status = 'skipped' AND c.note = _cancel_note
    ) THEN RETURN 'recorded_replacement_cancelled'; END IF;
    RETURN 'recorded';
  END IF;

  -- An admin already recorded this cut-off line as sent, without a reference. Keep that, and add the reference.
  IF l.status = 'sent' AND l.ses_message_id IS NULL THEN
    UPDATE public.email_messages SET ses_message_id = _reference WHERE id = l.id;
    RETURN 'recorded';
  END IF;

  IF l.status = 'sending' THEN
    UPDATE public.email_messages SET status = 'sent', ses_message_id = _reference, sent_at = clock_timestamp(), note = NULL WHERE id = l.id;
    RETURN 'recorded';
  END IF;

  IF NOT (l.status = 'failed' AND l.note = _marked_note) THEN RETURN 'conflict'; END IF;

  IF l.notice_key IS NOT NULL AND l.user_id IS NOT NULL THEN
    SELECT * INTO o FROM public.email_messages
    WHERE notice_key = l.notice_key AND user_id = l.user_id AND id <> l.id AND status IN ('queued', 'sending', 'sent')
    FOR UPDATE;
    IF FOUND AND o.status = 'queued' THEN
      UPDATE public.email_messages SET status = 'skipped', note = _cancel_note WHERE id = o.id;
      UPDATE public.email_messages SET status = 'sent', ses_message_id = _reference, sent_at = clock_timestamp(), note = NULL WHERE id = l.id;
      RETURN 'recorded_replacement_cancelled';
    ELSIF FOUND AND o.status = 'sending' THEN
      RETURN 'newer_send_in_flight';
    ELSIF FOUND THEN
      -- Both went out. The newer line keeps the member; this one is recorded as what it is, a delivered email, outside the rule.
      UPDATE public.email_messages SET status = 'sent', ses_message_id = _reference, sent_at = clock_timestamp(), note = _duplicate_note, notice_key = NULL WHERE id = l.id;
      RETURN 'recorded_duplicate';
    END IF;
  END IF;

  UPDATE public.email_messages SET status = 'sent', ses_message_id = _reference, sent_at = clock_timestamp(), note = NULL WHERE id = l.id;
  RETURN 'recorded';
END;
$$;
REVOKE ALL ON FUNCTION public.restore_accepted_email(uuid, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_accepted_email(uuid, text, text, text, text) TO service_role;

-- 3. The summary counted every "sending" line as interrupted, so two emails picked up a second ago
--    showed under "Didn't send". "interrupted" now means cut off (picked up 15 or more minutes ago
--    and never finished), and a new column counts the ones being sent right now. A confirmed
--    failure stays in "failed" alone. The column order of the earlier version is kept.
DROP FUNCTION public.email_campaign_stats(uuid[]);
CREATE FUNCTION public.email_campaign_stats(_ids uuid[])
RETURNS TABLE (campaign_id uuid, total bigint, sent bigint, failed bigint, waiting bigint, interrupted bigint, skipped bigint, clicks bigint, clickers bigint, in_progress bigint)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  SELECT m.campaign_id, count(*),
    count(*) FILTER (WHERE m.status = 'sent'), count(*) FILTER (WHERE m.status = 'failed'),
    count(*) FILTER (WHERE m.status = 'queued'),
    count(*) FILTER (WHERE m.status = 'sending' AND m.claimed_at <= clock_timestamp() - interval '15 minutes'),
    count(*) FILTER (WHERE m.status = 'skipped'),
    coalesce(sum(m.click_count), 0)::bigint, count(*) FILTER (WHERE m.click_count > 0),
    count(*) FILTER (WHERE m.status = 'sending' AND m.claimed_at > clock_timestamp() - interval '15 minutes')
  FROM public.email_messages m WHERE m.campaign_id = ANY(_ids) GROUP BY m.campaign_id;
$$;
REVOKE ALL ON FUNCTION public.email_campaign_stats(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_campaign_stats(uuid[]) TO service_role;
