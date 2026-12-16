DO $fix$
DECLARE src text; needle text;
BEGIN
  src := pg_get_functiondef('public.force_p2p_release(uuid,uuid,timestamptz,uuid,uuid,text,text)'::regprocedure);
  needle := 'f.admin_id = live.meta->>''forced_by_admin''';
  ASSERT position(needle IN src) > 0, 'live forced admin comparison missing';
  src := replace(src, needle, 'f.admin_id::text = live.meta->>''forced_by_admin''');
  EXECUTE src;
END $fix$;