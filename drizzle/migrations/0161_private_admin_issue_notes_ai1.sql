CREATE POLICY trade_events_hide_internal_notes
ON public.trade_events
AS RESTRICTIVE
FOR SELECT
TO authenticated
USING (event <> 'admin_issue_note');
COMMENT ON POLICY trade_events_hide_internal_notes ON public.trade_events IS 'Audit AI1: internal issue notes are read only through admin-checked server handlers; this restriction also applies alongside future permissive member read policies.';