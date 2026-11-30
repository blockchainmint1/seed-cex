-- Raise only the existing count ceilings; preserve the deployed function bodies and privileges.
DO $migration$
DECLARE
  _signature text;
  _definition text;
  _updated text;
BEGIN
  FOREACH _signature IN ARRAY ARRAY[
    'public.reserve_tsd_route(uuid,uuid,text,text,text,numeric,numeric,numeric,numeric,integer,text,text,text,numeric,numeric,text,uuid)',
    'public.reserve_two_step_swap(jsonb,numeric,numeric)',
    'public.reserve_hype_chain(jsonb)'
  ] LOOP
    SELECT pg_get_functiondef(_signature::regprocedure) INTO _definition;
    IF position('>= 5 THEN' IN _definition) = 0 OR position('You already have 5 ' IN _definition) = 0 THEN
      RAISE EXCEPTION 'Expected five-swap ceiling missing from %; refusing to change another rule.', _signature;
    END IF;
    _updated := replace(replace(_definition, '>= 5 THEN', '>= 10 THEN'), 'You already have 5 ', 'You already have 10 ');
    EXECUTE _updated;
  END LOOP;
END;
$migration$;