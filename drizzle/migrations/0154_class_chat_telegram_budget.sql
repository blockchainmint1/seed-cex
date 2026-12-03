CREATE TABLE public.class_chat_tg_minutes (
  minute timestamptz PRIMARY KEY,
  sent integer NOT NULL DEFAULT 0
);
GRANT ALL ON public.class_chat_tg_minutes TO service_role;
REVOKE ALL ON public.class_chat_tg_minutes FROM anon, authenticated;
ALTER TABLE public.class_chat_tg_minutes ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.claim_class_chat_tg(_n integer, _student boolean) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m timestamptz := date_trunc('minute', now()); used integer; granted integer;
BEGIN
  IF _n <= 0 THEN RETURN 0; END IF;
  INSERT INTO public.class_chat_tg_minutes (minute, sent) VALUES (m, 0) ON CONFLICT (minute) DO NOTHING;
  SELECT sent INTO used FROM public.class_chat_tg_minutes WHERE minute = m FOR UPDATE;
  granted := CASE WHEN _student THEN greatest(0, least(_n, 600 - used)) ELSE _n END;
  UPDATE public.class_chat_tg_minutes SET sent = sent + granted WHERE minute = m;
  DELETE FROM public.class_chat_tg_minutes WHERE minute < now() - interval '1 hour';
  RETURN granted;
END $$;
REVOKE ALL ON FUNCTION public.claim_class_chat_tg(integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_class_chat_tg(integer, boolean) TO service_role;