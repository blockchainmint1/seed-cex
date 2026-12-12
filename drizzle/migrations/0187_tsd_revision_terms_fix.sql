-- A sell revision precedes the swap, so its actual USDC proceeds cannot be approval terms yet.
CREATE OR REPLACE FUNCTION public.tsd_revision_terms(r public.tsd_routes) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=public AS $$
 SELECT jsonb_build_object(
  'route_kind','tsd_route_revision','route_id',r.id,'revision',1,
  'fresh_out',r.approved_fresh_out,'resume_stage',r.resume_stage,
  'original',public.tsd_approval_terms(r))
$$;
