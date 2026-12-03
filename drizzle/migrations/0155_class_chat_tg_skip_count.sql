CREATE TABLE public.class_chat_tg_skips (
  day date PRIMARY KEY,
  skipped integer NOT NULL DEFAULT 0
);
GRANT ALL ON public.class_chat_tg_skips TO service_role;
REVOKE ALL ON public.class_chat_tg_skips FROM anon, authenticated;
ALTER TABLE public.class_chat_tg_skips ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.claim_class_chat_tg(_n integer, _student boolean) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m timestamptz := date_trunc('minute', now()); used integer; granted integer;
BEGIN
  IF _n <= 0 THEN RETURN 0; END IF;
  INSERT INTO public.class_chat_tg_minutes (minute, sent) VALUES (m, 0) ON CONFLICT (minute) DO NOTHING;
  SELECT sent INTO used FROM public.class_chat_tg_minutes WHERE minute = m FOR UPDATE;
  granted := CASE WHEN _student THEN greatest(0, least(_n, 600 - used)) ELSE _n END;
  UPDATE public.class_chat_tg_minutes SET sent = sent + granted WHERE minute = m;
  IF granted < _n THEN
    INSERT INTO public.class_chat_tg_skips (day, skipped) VALUES ((now() AT TIME ZONE 'utc')::date, _n - granted)
    ON CONFLICT (day) DO UPDATE SET skipped = public.class_chat_tg_skips.skipped + EXCLUDED.skipped;
  END IF;
  DELETE FROM public.class_chat_tg_minutes WHERE minute < now() - interval '1 hour';
  RETURN granted;
END $$;
REVOKE ALL ON FUNCTION public.claim_class_chat_tg(integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_class_chat_tg(integer, boolean) TO service_role;