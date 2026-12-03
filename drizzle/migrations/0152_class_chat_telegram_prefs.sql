CREATE TABLE public.class_chat_prefs (
  user_id uuid NOT NULL,
  class_slug text NOT NULL,
  announcements boolean NOT NULL DEFAULT true,
  team boolean NOT NULL DEFAULT false,
  students boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, class_slug)
);
GRANT ALL ON public.class_chat_prefs TO service_role;
REVOKE ALL ON public.class_chat_prefs FROM anon, authenticated;
ALTER TABLE public.class_chat_prefs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_chat_messages ADD COLUMN announced boolean NOT NULL DEFAULT false;
CREATE OR REPLACE FUNCTION public.class_chat_messages_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Class chat messages are never deleted'; END IF;
  IF NEW.body <> OLD.body OR NEW.user_id <> OLD.user_id OR NEW.class_slug <> OLD.class_slug OR NEW.created_at <> OLD.created_at OR NEW.is_admin <> OLD.is_admin THEN
    RAISE EXCEPTION 'Class chat messages cannot be edited';
  END IF;
  IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN RAISE EXCEPTION 'Removal is permanent'; END IF;
  IF OLD.announced AND NOT NEW.announced THEN RAISE EXCEPTION 'Announcement flag is one-way'; END IF;
  RETURN NEW;
END $$;