REVOKE ALL ON public.ad_intake_campaigns,public.ad_intake_invites,public.ad_intake_assets,public.ad_intake_events FROM anon,authenticated,service_role;
GRANT SELECT ON public.ad_intake_campaigns,public.ad_intake_assets,public.ad_intake_events TO authenticated;
GRANT ALL ON public.ad_intake_campaigns,public.ad_intake_invites,public.ad_intake_assets TO service_role;
GRANT SELECT,INSERT ON public.ad_intake_events TO service_role;