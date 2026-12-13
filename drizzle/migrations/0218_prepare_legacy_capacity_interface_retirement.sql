CREATE FUNCTION public.retire_capacity_free_swap_interfaces() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 REVOKE ALL ON FUNCTION public.reserve_swap_send_owned(jsonb),public.reserve_approved_swap_owned(uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
 COMMENT ON FUNCTION public.reserve_swap_send_owned(jsonb) IS 'DEPRECATED: reserve_swap_send_capacity is required; execution revoked after capacity deployment.';
 COMMENT ON FUNCTION public.reserve_approved_swap_owned(uuid,jsonb,jsonb) IS 'DEPRECATED: reserve_approved_swap_capacity is required; execution revoked after capacity deployment.';
END $$;
REVOKE ALL ON FUNCTION public.retire_capacity_free_swap_interfaces() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.retire_capacity_free_swap_interfaces() TO service_role;