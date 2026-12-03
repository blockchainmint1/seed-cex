CREATE OR REPLACE FUNCTION public.ping_class_chat_typing(_slug text, _user uuid) RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM public.class_chat_typing WHERE class_slug = _slug AND at < now() - interval '1 minute';
  INSERT INTO public.class_chat_typing (class_slug, user_id, at) VALUES (_slug, _user, now())
  ON CONFLICT (class_slug, user_id) DO UPDATE SET at = now() WHERE public.class_chat_typing.at < now() - interval '3 seconds';
$$;
REVOKE ALL ON FUNCTION public.ping_class_chat_typing(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ping_class_chat_typing(text, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.class_chat_version(_slug text, _user uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT concat_ws('|',
    (SELECT max(created_at)::text FROM public.class_chat_messages WHERE class_slug = _slug),
    (SELECT max(created_at)::text FROM public.class_chat_events WHERE class_slug = _slug),
    (SELECT updated_at::text FROM public.class_chat_rooms WHERE class_slug = _slug),
    (SELECT updated_at::text FROM public.class_chat_prefs WHERE class_slug = _slug AND user_id = _user),
    (SELECT telegram_verified::text || coalesce(telegram_chat_id::text, '') FROM public.profiles WHERE id = _user),
    (SELECT 't:' || coalesce(string_agg(user_id::text, ',' ORDER BY user_id), '') FROM public.class_chat_typing
       WHERE class_slug = _slug AND user_id <> _user AND at >= now() - interval '8 seconds'))
$$;
REVOKE ALL ON FUNCTION public.class_chat_version(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.class_chat_version(text, uuid) TO service_role;