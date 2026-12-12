ALTER TABLE public.brain_items ADD COLUMN note text NOT NULL DEFAULT '', ADD COLUMN archived_at timestamptz, ADD COLUMN plan_requested_at timestamptz, ADD COLUMN plan_included_at timestamptz;
ALTER TABLE public.brain_reviews ADD COLUMN note text NOT NULL DEFAULT '';
CREATE INDEX brain_items_plan_idx ON public.brain_items(plan_requested_at) WHERE plan_requested_at IS NOT NULL;
CREATE FUNCTION public.brain_item_action(_id uuid,_actor uuid,_action text,_note text) RETURNS void LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF _action NOT IN ('note','archive','unarchive','to_plan','off_plan','in_plan') THEN RAISE EXCEPTION 'Invalid action'; END IF;
  IF length(coalesce(_note,'')) > 2000 THEN RAISE EXCEPTION 'Note too long'; END IF;
  UPDATE brain_items SET
    note = CASE WHEN _action='note' THEN coalesce(_note,'') ELSE note END,
    archived_at = CASE WHEN _action='archive' THEN now() WHEN _action='unarchive' THEN NULL ELSE archived_at END,
    plan_requested_at = CASE WHEN _action='to_plan' THEN now() WHEN _action='off_plan' THEN NULL ELSE plan_requested_at END,
    plan_included_at = CASE WHEN _action='in_plan' THEN now() WHEN _action IN ('to_plan','off_plan') THEN NULL ELSE plan_included_at END,
    reviewed_by=_actor, reviewed_at=now()
  WHERE id=_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item unavailable'; END IF;
  INSERT INTO brain_reviews(item_id,actor_id,status,note) VALUES(_id,_actor,_action,coalesce(_note,''));
END $$;
REVOKE ALL ON FUNCTION public.brain_item_action(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.brain_item_action(uuid,uuid,text,text) TO service_role;