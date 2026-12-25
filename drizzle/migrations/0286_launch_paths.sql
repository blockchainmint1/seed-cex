-- Launch paths: one row per money path the owner opens after testing it.
-- A missing row means the path's default in src/lib/paths/registry.ts (never wider than testers).
-- Server-only: the site reads states through a server function, never the browser's own key.
CREATE TABLE public.launch_paths (
  key text PRIMARY KEY CHECK (key ~ '^[a-z0-9_]{2,40}$'),
  state text NOT NULL CHECK (state IN ('off', 'testers', 'open')),
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 4000),
  tested_at timestamptz,
  tested_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
ALTER TABLE public.launch_paths ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.launch_paths FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.launch_paths TO service_role;
COMMENT ON TABLE public.launch_paths IS 'Owner switches for money paths (Admin → Trading → Paths). Server-only.';

-- Every change, kept for good: who switched what, from what to what, and the note at the time.
CREATE TABLE public.launch_path_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  key text NOT NULL,
  from_state text,
  to_state text NOT NULL CHECK (to_state IN ('off', 'testers', 'open')),
  tested boolean NOT NULL DEFAULT false,
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 4000),
  actor_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX launch_path_events_key_idx ON public.launch_path_events (key, created_at DESC);
ALTER TABLE public.launch_path_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.launch_path_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.launch_path_events TO service_role;
CREATE FUNCTION public.launch_path_events_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'launch path history is append-only'; END $$;
CREATE TRIGGER launch_path_events_immutable BEFORE UPDATE OR DELETE ON public.launch_path_events
  FOR EACH ROW EXECUTE FUNCTION public.launch_path_events_immutable();

-- One save: the switch and its history line together, admin role checked in the database.
CREATE FUNCTION public.set_launch_path(_actor uuid, _key text, _state text, _notes text, _tested boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE prev public.launch_paths;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _actor AND role = 'admin') THEN RETURN 'not_admin'; END IF;
  IF _state NOT IN ('off', 'testers', 'open') THEN RETURN 'bad_state'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('launch-path:' || _key, 0));
  SELECT * INTO prev FROM public.launch_paths WHERE key = _key FOR UPDATE;
  INSERT INTO public.launch_paths (key, state, notes, tested_at, tested_by, updated_at, updated_by)
  VALUES (_key, _state, coalesce(_notes, ''), CASE WHEN _tested THEN now() END, CASE WHEN _tested THEN _actor END, now(), _actor)
  ON CONFLICT (key) DO UPDATE SET state = _state, notes = coalesce(_notes, ''),
    tested_at = CASE WHEN _tested THEN now() ELSE public.launch_paths.tested_at END,
    tested_by = CASE WHEN _tested THEN _actor ELSE public.launch_paths.tested_by END,
    updated_at = now(), updated_by = _actor;
  INSERT INTO public.launch_path_events (key, from_state, to_state, tested, note, actor_id)
  VALUES (_key, prev.state, _state, coalesce(_tested, false), coalesce(_notes, ''), _actor);
  RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION public.set_launch_path(uuid, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_launch_path(uuid, text, text, text, boolean) TO service_role;
