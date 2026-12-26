-- Audit SEEDS-017: a send and its whole recipient list are saved in one transaction.
-- Before, the app wrote the list in groups of 500. A failure after the first group left those
-- people "waiting" in a send that never started, and they were then left out of the next one.
-- This function saves everything or nothing: any error (a bad row, a repeated address, a lost
-- connection) rolls the whole call back, so there is no half-prepared send to recover.
CREATE FUNCTION public.prepare_email_campaign(_campaign jsonb, _people jsonb)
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
BEGIN
  IF _people IS NULL OR jsonb_typeof(_people) <> 'array' OR jsonb_array_length(_people) = 0 THEN
    RAISE EXCEPTION 'An email needs at least one recipient';
  END IF;
  _want := jsonb_array_length(_people);

  INSERT INTO public.email_campaigns (subject, body, eyebrow, button_label, button_url, audience, audience_label, kind, track_links, created_by)
  VALUES (
    _campaign->>'subject', _campaign->>'body', _campaign->>'eyebrow', _campaign->>'button_label', _campaign->>'button_url',
    _campaign->>'audience', _campaign->>'audience_label', _campaign->>'kind', COALESCE((_campaign->>'track_links')::boolean, true), _by
  )
  RETURNING id INTO _id;

  -- One waiting line per person. The unique index on (campaign_id, to_email) refuses a repeated address.
  INSERT INTO public.email_messages (campaign_id, user_id, to_email, to_name, template, subject, status, sent_by)
  SELECT _id, p.user_id, p.to_email, p.to_name, 'announcement', p.subject, 'queued', _by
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
