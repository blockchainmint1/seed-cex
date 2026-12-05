ALTER TABLE public.ai_plan_moves ADD COLUMN dex_swap_id uuid, ADD COLUMN wrapped_chain_id uuid;
CREATE UNIQUE INDEX ai_plan_moves_dex_swap ON public.ai_plan_moves (dex_swap_id) WHERE dex_swap_id IS NOT NULL;
CREATE UNIQUE INDEX ai_plan_moves_wrapped_chain ON public.ai_plan_moves (wrapped_chain_id) WHERE wrapped_chain_id IS NOT NULL;
CREATE FUNCTION public.ai_plan_moves_link_guard() RETURNS trigger LANGUAGE plpgsql SET search_path TO public AS $$
BEGIN
  IF (OLD.dex_swap_id IS NOT NULL AND NEW.dex_swap_id IS DISTINCT FROM OLD.dex_swap_id)
    OR (OLD.wrapped_chain_id IS NOT NULL AND NEW.wrapped_chain_id IS DISTINCT FROM OLD.wrapped_chain_id)
    OR (OLD.route_id IS NOT NULL AND NEW.route_id IS DISTINCT FROM OLD.route_id) THEN
    RAISE EXCEPTION 'A basket trade''s swap link is write-once.';
  END IF;
  IF (NEW.route_id IS NOT NULL)::int + (NEW.dex_swap_id IS NOT NULL)::int + (NEW.wrapped_chain_id IS NOT NULL)::int > 1 THEN
    RAISE EXCEPTION 'A basket trade links at most one swap.';
  END IF;
  IF NEW.status = 'queued' AND (NEW.dex_swap_id IS NOT NULL OR NEW.wrapped_chain_id IS NOT NULL) THEN
    RAISE EXCEPTION 'A basket trade with a swap can never be queued again.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ai_plan_moves_link_guard BEFORE UPDATE ON public.ai_plan_moves FOR EACH ROW EXECUTE FUNCTION public.ai_plan_moves_link_guard();