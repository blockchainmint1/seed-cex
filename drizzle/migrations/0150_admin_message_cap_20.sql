CREATE OR REPLACE FUNCTION public.log_admin_member_message(_actor uuid,_user uuid,_request uuid,_channel text,_subject text,_message text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=_actor AND role='admin') THEN RAISE EXCEPTION 'Admin required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('admin-msg:' || _actor::text));
 IF EXISTS(SELECT 1 FROM public.admin_member_messages WHERE request_id=_request) THEN RETURN 'duplicate'; END IF;
 IF (SELECT count(*) FROM public.admin_member_messages WHERE actor_id=_actor AND created_at > now()-interval '24 hours') >= 20 THEN RETURN 'cap'; END IF;
 INSERT INTO public.admin_member_messages(actor_id,user_id,request_id,channel,subject,message) VALUES(_actor,_user,_request,_channel,_subject,_message);
 RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION public.log_admin_member_message(uuid,uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.log_admin_member_message(uuid,uuid,uuid,text,text,text) TO service_role;