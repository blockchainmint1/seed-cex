CREATE TABLE public.class_chat_typing (
  class_slug text NOT NULL,
  user_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (class_slug, user_id)
);
REVOKE ALL ON public.class_chat_typing FROM anon, authenticated;
GRANT ALL ON public.class_chat_typing TO service_role;
ALTER TABLE public.class_chat_typing ENABLE ROW LEVEL SECURITY;