-- HME Sentinel receiving side (auditor review 3): each cutoff notice is recorded once, and a
-- verified cutoff pauses new orders and matching until an admin lifts the pause.
--
-- A notice is one per source topic + application + cutoff id + notice type. The source topic is the
-- one Amazon SNS topic this Seeds environment accepts, so a staging notice can never stand in for a
-- live one. So "cut off" and "key destroyed"
-- for the same cutoff are two notices and a repeated delivery of either is the same notice.
-- Nothing here touches a key, an order, a trade or a link.

CREATE TABLE public.sentinel_notices (
  source_topic text NOT NULL CHECK (length(source_topic) <= 320 AND source_topic ~ '^arn:aws:sns:[a-z0-9-]+:[0-9]{12}:[A-Za-z0-9_-]+$'),
  app text NOT NULL CHECK (app = 'seeds'),
  incident_id text NOT NULL CHECK (incident_id ~ '^[0-9a-f]{6,32}$'),
  notice_type text NOT NULL CHECK (notice_type IN ('sentinel.sever', 'sentinel.destroy')),
  notice jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  deliveries integer NOT NULL DEFAULT 1,
  relay_claimed_until timestamptz,
  relayed_at timestamptz,
  PRIMARY KEY (source_topic, app, incident_id, notice_type)
);

-- One row per notice that paused trading. Trading is paused while any row has no lifted_at.
CREATE TABLE public.sentinel_trading_pauses (
  source_topic text NOT NULL,
  app text NOT NULL,
  incident_id text NOT NULL,
  notice_type text NOT NULL,
  paused_at timestamptz NOT NULL DEFAULT now(),
  lifted_at timestamptz,
  lifted_by uuid,
  lift_note text,
  PRIMARY KEY (source_topic, app, incident_id, notice_type),
  FOREIGN KEY (source_topic, app, incident_id, notice_type) REFERENCES public.sentinel_notices (source_topic, app, incident_id, notice_type),
  CHECK ((lifted_at IS NULL) = (lifted_by IS NULL)),
  CHECK ((lifted_at IS NULL AND lift_note IS NULL) OR (lift_note IS NOT NULL AND length(btrim(lift_note)) BETWEEN 10 AND 500))
);
CREATE INDEX sentinel_trading_pauses_open ON public.sentinel_trading_pauses (paused_at) WHERE lifted_at IS NULL;

ALTER TABLE public.sentinel_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sentinel_trading_pauses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sentinel_notices, public.sentinel_trading_pauses FROM PUBLIC, anon, authenticated;

-- Notices are history: never deleted, and only the delivery count and relay marks may change.
CREATE FUNCTION public.sentinel_notices_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Sentinel notices are never deleted'; END IF;
  IF (NEW.source_topic, NEW.app, NEW.incident_id, NEW.notice_type, NEW.notice, NEW.received_at)
     IS DISTINCT FROM (OLD.source_topic, OLD.app, OLD.incident_id, OLD.notice_type, OLD.notice, OLD.received_at) THEN
    RAISE EXCEPTION 'A recorded Sentinel notice cannot be changed';
  END IF;
  IF OLD.relayed_at IS NOT NULL AND NEW.relayed_at IS DISTINCT FROM OLD.relayed_at THEN
    RAISE EXCEPTION 'A relayed Sentinel notice stays relayed';
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER sentinel_notices_guard BEFORE UPDATE OR DELETE ON public.sentinel_notices
  FOR EACH ROW EXECUTE FUNCTION public.sentinel_notices_guard();

-- Pauses are history too: never deleted, lifted once, nothing else changes.
CREATE FUNCTION public.sentinel_trading_pauses_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Sentinel pauses are never deleted'; END IF;
  IF OLD.lifted_at IS NOT NULL THEN RAISE EXCEPTION 'A lifted Sentinel pause cannot be changed'; END IF;
  IF (NEW.source_topic, NEW.app, NEW.incident_id, NEW.notice_type, NEW.paused_at)
     IS DISTINCT FROM (OLD.source_topic, OLD.app, OLD.incident_id, OLD.notice_type, OLD.paused_at) THEN
    RAISE EXCEPTION 'A Sentinel pause can only be lifted';
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER sentinel_trading_pauses_guard BEFORE UPDATE OR DELETE ON public.sentinel_trading_pauses
  FOR EACH ROW EXECUTE FUNCTION public.sentinel_trading_pauses_guard();

-- Record a verified notice and, in the same transaction, pause trading for it.
-- Returns what the caller should do about telling the team:
--   'relay' this caller sends the message now, then calls mark_sentinel_notice_relayed
--   'busy'  another delivery is sending it right now; ask to be called again
--   'done'  already sent; nothing to do
-- A repeated delivery never opens a second pause and never reopens a lifted one.
CREATE FUNCTION public.record_sentinel_notice(_source_topic text, _app text, _incident_id text, _notice_type text, _notice jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $function$
DECLARE n public.sentinel_notices;
BEGIN
  INSERT INTO public.sentinel_notices (source_topic, app, incident_id, notice_type, notice)
  VALUES (_source_topic, _app, _incident_id, _notice_type, _notice)
  ON CONFLICT (source_topic, app, incident_id, notice_type) DO UPDATE SET deliveries = public.sentinel_notices.deliveries + 1
  RETURNING * INTO n;

  INSERT INTO public.sentinel_trading_pauses (source_topic, app, incident_id, notice_type)
  VALUES (_source_topic, _app, _incident_id, _notice_type)
  ON CONFLICT (source_topic, app, incident_id, notice_type) DO NOTHING;

  IF n.relayed_at IS NOT NULL THEN RETURN 'done'; END IF;
  IF n.relay_claimed_until IS NOT NULL AND n.relay_claimed_until > now() THEN RETURN 'busy'; END IF;
  UPDATE public.sentinel_notices SET relay_claimed_until = now() + interval '45 seconds'
  WHERE source_topic = _source_topic AND app = _app AND incident_id = _incident_id AND notice_type = _notice_type;
  RETURN 'relay';
END $function$;

CREATE FUNCTION public.mark_sentinel_notice_relayed(_source_topic text, _app text, _incident_id text, _notice_type text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $function$
  UPDATE public.sentinel_notices SET relayed_at = now()
  WHERE source_topic = _source_topic AND app = _app AND incident_id = _incident_id AND notice_type = _notice_type AND relayed_at IS NULL;
$function$;

-- The open pauses, oldest first. An empty list means trading is not paused by Sentinel.
CREATE FUNCTION public.sentinel_open_pauses()
RETURNS TABLE (incident_id text, notice_type text, paused_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $function$
  SELECT incident_id, notice_type, paused_at FROM public.sentinel_trading_pauses
  WHERE lifted_at IS NULL ORDER BY paused_at;
$function$;

-- Lift every open pause. Called only after requireAdmin; the note says why it is safe to trade again.
CREATE FUNCTION public.lift_sentinel_pauses(_admin uuid, _note text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $function$
DECLARE lifted integer;
BEGIN
  IF _admin IS NULL OR NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _admin AND role = 'admin') THEN
    RAISE EXCEPTION 'Only an admin can lift a Sentinel pause';
  END IF;
  UPDATE public.sentinel_trading_pauses SET lifted_at = now(), lifted_by = _admin, lift_note = btrim(_note)
  WHERE lifted_at IS NULL;
  GET DIAGNOSTICS lifted = ROW_COUNT;
  RETURN lifted;
END $function$;

REVOKE ALL ON FUNCTION public.record_sentinel_notice(text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_sentinel_notice_relayed(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sentinel_open_pauses() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lift_sentinel_pauses(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sentinel_notices_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sentinel_trading_pauses_guard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_sentinel_notice(text, text, text, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_sentinel_notice_relayed(text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.sentinel_open_pauses() TO service_role;
GRANT EXECUTE ON FUNCTION public.lift_sentinel_pauses(uuid, text) TO service_role;
