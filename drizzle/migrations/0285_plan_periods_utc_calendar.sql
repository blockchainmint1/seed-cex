-- SEEDS-008: plan periods are counted on the UTC calendar, whatever time zone the database
-- session uses. "start + 1 month" on a timestamptz follows the session's calendar, so the same
-- payment could end up to three days early or late (1 March 00:00 UTC + 1 month gave 29 March
-- in America/Montevideo). Pinning the time zone on the functions makes the result the same in
-- every session without touching their bodies.
ALTER FUNCTION public.confirm_plan_payment(uuid, text, text, text, timestamptz) SET timezone = 'UTC';
ALTER FUNCTION public.claim_miner_pro_month(uuid) SET timezone = 'UTC';
