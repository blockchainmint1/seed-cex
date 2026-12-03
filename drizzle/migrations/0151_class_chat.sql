CREATE TABLE public.class_chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  class_slug text NOT NULL,
  user_id uuid NOT NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  is_admin boolean NOT NULL DEFAULT false,
  pinned boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  deleted_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX class_chat_messages_room_idx ON public.class_chat_messages (class_slug, created_at DESC);
CREATE TABLE public.class_chat_rooms (
  class_slug text PRIMARY KEY,
  admins_only boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.class_chat_mutes (
  class_slug text NOT NULL,
  user_id uuid NOT NULL,
  muted_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (class_slug, user_id)
);
CREATE TABLE public.class_chat_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  class_slug text NOT NULL,
  actor_id uuid NOT NULL,
  action text NOT NULL,
  message_id uuid,
  target_user uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.class_chat_messages, public.class_chat_rooms, public.class_chat_mutes TO service_role;
GRANT SELECT, INSERT ON public.class_chat_events TO service_role;
REVOKE ALL ON public.class_chat_messages, public.class_chat_rooms, public.class_chat_mutes, public.class_chat_events FROM anon, authenticated;
ALTER TABLE public.class_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_chat_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_chat_mutes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_chat_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.class_chat_messages_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Class chat messages are never deleted'; END IF;
  IF NEW.body <> OLD.body OR NEW.user_id <> OLD.user_id OR NEW.class_slug <> OLD.class_slug OR NEW.created_at <> OLD.created_at OR NEW.is_admin <> OLD.is_admin THEN
    RAISE EXCEPTION 'Class chat messages cannot be edited';
  END IF;
  IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN RAISE EXCEPTION 'Removal is permanent'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER class_chat_messages_guard BEFORE UPDATE OR DELETE ON public.class_chat_messages FOR EACH ROW EXECUTE FUNCTION public.class_chat_messages_guard();

CREATE OR REPLACE FUNCTION public.post_class_chat_message(_user uuid, _slug text, _body text, _is_admin boolean) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('class-chat:' || _user::text));
  IF NOT _is_admin THEN
    IF EXISTS (SELECT 1 FROM public.class_chat_mutes WHERE class_slug = _slug AND user_id = _user) THEN RETURN 'muted'; END IF;
    IF EXISTS (SELECT 1 FROM public.class_chat_rooms WHERE class_slug = _slug AND admins_only) THEN RETURN 'admins_only'; END IF;
    IF EXISTS (SELECT 1 FROM public.class_chat_messages WHERE user_id = _user AND created_at > now() - interval '3 seconds') THEN RETURN 'slow'; END IF;
    IF (SELECT count(*) FROM public.class_chat_messages WHERE user_id = _user AND created_at > now() - interval '1 minute') >= 10 THEN RETURN 'slow'; END IF;
  END IF;
  INSERT INTO public.class_chat_messages (class_slug, user_id, body, is_admin) VALUES (_slug, _user, _body, _is_admin);
  RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION public.post_class_chat_message(uuid, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_class_chat_message(uuid, text, text, boolean) TO service_role;