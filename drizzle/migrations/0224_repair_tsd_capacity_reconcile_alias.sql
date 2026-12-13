-- PREPARED ONLY: do not apply before independent review and explicit live approval.
-- Renames only the final query alias to avoid collision with the PL/pgSQL h row.
-- Applying this function can resume already-approved routes via existing workers.
CREATE OR REPLACE FUNCTION public.reconcile_tsd_route_capacity(_route_id uuid,_expected jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.tsd_routes; h public.asset_capacity_holds; e RECORD; expected jsonb; wanted numeric; found boolean;
BEGIN
 SELECT * INTO r FROM public.tsd_routes WHERE id=_route_id;
 IF NOT FOUND OR jsonb_typeof(_expected) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid route capacity reconciliation'; END IF;
 FOR h IN SELECT * FROM public.asset_capacity_holds WHERE owner_kind='tsd_route' AND owner_id=_route_id AND released_at IS NULL LOOP
  SELECT value,TRUE INTO expected,found FROM jsonb_array_elements(_expected) WHERE upper(value->>'asset')=h.asset AND value->>'source_address'=h.source_address AND value->>'phase'=h.phase LIMIT 1;
  IF NOT COALESCE(found,FALSE) THEN
   PERFORM public.release_asset_capacity('tsd_route',_route_id,'route finality reconciliation',h.phase);
  ELSE
   wanted:=(expected->>'amount')::numeric;
   IF wanted>h.amount THEN RAISE EXCEPTION 'Route capacity must be acquired before reconciliation'; END IF;
   IF wanted<h.amount THEN
    PERFORM pg_advisory_xact_lock(hashtext('capacity:'||h.user_id::text||':'||h.asset||':'||h.source_address));
    DELETE FROM public.asset_capacity_sessions WHERE user_id=h.user_id AND asset=h.asset AND source_address=h.source_address;
    UPDATE public.asset_capacity_holds SET amount=wanted,updated_at=now() WHERE id=h.id;
   END IF;
  END IF;
 END LOOP;
 FOR e IN SELECT value FROM jsonb_array_elements(_expected) LOOP
  IF (e.value->>'amount')::numeric>0 AND NOT EXISTS(SELECT 1 FROM public.asset_capacity_holds held WHERE held.owner_kind='tsd_route' AND held.owner_id=_route_id
   AND held.phase=e.value->>'phase' AND held.asset=upper(e.value->>'asset') AND held.source_address=e.value->>'source_address' AND held.released_at IS NULL) THEN
   RAISE EXCEPTION 'Route capacity is missing; acquire it before the next payment';
  END IF;
 END LOOP;
END $$;
