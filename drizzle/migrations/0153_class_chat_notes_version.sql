ALTER TABLE public.class_chat_events ADD COLUMN note text CHECK (note IS NULL OR char_length(note) <= 200);
CREATE OR REPLACE FUNCTION public.class_chat_version(_slug text, _user uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT concat_ws('|',
    (SELECT max(created_at)::text FROM public.class_chat_messages WHERE class_slug = _slug),
    (SELECT max(created_at)::text FROM public.class_chat_events WHERE class_slug = _slug),
    (SELECT updated_at::text FROM public.class_chat_rooms WHERE class_slug = _slug),
    (SELECT updated_at::text FROM public.class_chat_prefs WHERE class_slug = _slug AND user_id = _user),
    (SELECT telegram_verified::text || coalesce(telegram_chat_id::text, '') FROM public.profiles WHERE id = _user))
$$;
REVOKE ALL ON FUNCTION public.class_chat_version(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.class_chat_version(text, uuid) TO service_role;