-- P2P releases use the capacity owner kind 'p2p_trade'. acquire_asset_capacity refused any
-- owner kind containing a digit ('^[a-z_]+$'), so every P2P release failed with
-- 'Invalid capacity reservation' before any balance was read. Allow digits, as the phase
-- check beside it already does. The live definition is rewritten in place so every other
-- byte of the reviewed function (and its grants) stays unchanged.
DO $do$
DECLARE d text; old_check text := $s$_owner_kind!~'^[a-z_]+$'$s$; new_check text := $s$_owner_kind!~'^[a-z0-9_]+$'$s$; n int;
BEGIN
  SELECT pg_get_functiondef('public.acquire_asset_capacity(uuid,text,uuid,jsonb)'::regprocedure) INTO d;
  n := (length(d) - length(replace(d, old_check, ''))) / length(old_check);
  IF n <> 1 THEN RAISE EXCEPTION 'Expected exactly one owner-kind check in acquire_asset_capacity, found %', n; END IF;
  EXECUTE replace(d, old_check, new_check);
END
$do$;