-- One send owns each member of an account notice (audit SEEDS-019), and a cut-off line can be
-- recorded as sent (audit SEEDS-020).
--
-- SEEDS-019. Lines were unique only inside one send. Two sends of the same PIN notice started at the
-- same moment could both save the same members; each then saw the other's lines being sent and
-- skipped its own, so nobody was emailed. From here on a member can have at most one live line
-- (waiting, sending or sent) per notice across all sends. The second send is refused whole when it
-- is saved. A line that failed or was cancelled is not live, so that member can go in a new send.

ALTER TABLE public.email_messages ADD COLUMN notice_key text;

-- Lines saved before this ran: the earliest live line of each member keeps the notice.
UPDATE public.email_messages m SET notice_key = c.audience
FROM public.email_campaigns c
WHERE c.id = m.campaign_id AND c.audience LIKE 'pin\_reset:%' AND m.user_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.email_messages o JOIN public.email_campaigns oc ON oc.id = o.campaign_id
    WHERE oc.audience = c.audience AND o.user_id = m.user_id AND o.id <> m.id
      AND o.status IN ('queued', 'sending', 'sent') AND m.status IN ('queued', 'sending', 'sent')
      AND (o.created_at, o.id) < (m.created_at, m.id)
  );

CREATE UNIQUE INDEX email_messages_one_live_notice ON public.email_messages (notice_key, user_id)
  WHERE notice_key IS NOT NULL AND status IN ('queued', 'sending', 'sent');

-- The same function as migration 0288, now stamping each line of an account notice with the notice
-- it belongs to. A notice line must name its member, or the rule above could not hold for it.
CREATE OR REPLACE FUNCTION public.prepare_email_campaign(_campaign jsonb, _people jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  _id uuid;
  _want integer;
  _got integer;
  _by uuid := (_campaign->>'created_by')::uuid;
  _notice text := CASE WHEN _campaign->>'audience' LIKE 'pin\_reset:%' THEN _campaign->>'audience' END;
BEGIN
  IF _people IS NULL OR jsonb_typeof(_people) <> 'array' OR jsonb_array_length(_people) = 0 THEN
    RAISE EXCEPTION 'An email needs at least one recipient';
  END IF;
  _want := jsonb_array_length(_people);
  IF _notice IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_to_recordset(_people) AS p(user_id uuid) WHERE p.user_id IS NULL) THEN
    RAISE EXCEPTION 'An account notice needs a member on every line';
  END IF;

  INSERT INTO public.email_campaigns (subject, body, eyebrow, button_label, button_url, audience, audience_label, kind, track_links, created_by)
  VALUES (
    _campaign->>'subject', _campaign->>'body', _campaign->>'eyebrow', _campaign->>'button_label', _campaign->>'button_url',
    _campaign->>'audience', _campaign->>'audience_label', _campaign->>'kind', COALESCE((_campaign->>'track_links')::boolean, true), _by
  )
  RETURNING id INTO _id;

  -- One waiting line per person. The unique index on (campaign_id, to_email) refuses a repeated address;
  -- email_messages_one_live_notice refuses a member who already has a live line for this notice in any send.
  INSERT INTO public.email_messages (campaign_id, user_id, to_email, to_name, template, subject, status, sent_by, notice_key)
  SELECT _id, p.user_id, p.to_email, p.to_name, 'announcement', p.subject, 'queued', _by, _notice
  FROM jsonb_to_recordset(_people) AS p(user_id uuid, to_email text, to_name text, subject text);
  GET DIAGNOSTICS _got = ROW_COUNT;

  IF _got <> _want THEN
    RAISE EXCEPTION 'Recipient list incomplete: % of % saved', _got, _want;
  END IF;
  RETURN _id;
END;
$$;
REVOKE ALL ON FUNCTION public.prepare_email_campaign(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_email_campaign(jsonb, jsonb) TO service_role;

-- SEEDS-020. One cut-off line, recorded as sent by an admin who knows it went out (the mail service
-- accepted it but the result could not be saved). Same rule as mark_stale_email_sends: only a line
-- picked up 15 or more minutes ago, by the database clock. Returns how many lines changed (0 or 1).
CREATE FUNCTION public.record_stale_email_sent(_campaign uuid, _line uuid, _note text)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  _n integer;
BEGIN
  UPDATE public.email_messages SET status = 'sent', sent_at = claimed_at, note = _note
  WHERE id = _line AND campaign_id = _campaign AND status = 'sending'
    AND claimed_at <= clock_timestamp() - interval '15 minutes';
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END;
$$;
REVOKE ALL ON FUNCTION public.record_stale_email_sent(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_stale_email_sent(uuid, uuid, text) TO service_role;
