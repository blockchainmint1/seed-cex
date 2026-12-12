DO $check$
DECLARE result_row record; n integer:=0;
BEGIN
 FOR result_row IN (
-- Read-only regression against the deployed TP1 terms predicate. No wallets, rows or payments are created.
WITH inputs(direction,coin,coin_asset) AS (VALUES ('buy','BTC','BTC.BTC'),('sell','BTC','BTC.BTC'),('sell','USDC','ETH.USDC')),
routes AS (
 SELECT jsonb_populate_record(NULL::public.tsd_routes, jsonb_build_object(
  'id','11111111-1111-1111-1111-111111111111','user_id','33333333-3333-3333-3333-333333333333',
  'link_id','44444444-4444-4444-4444-444444444444','approval_id','22222222-2222-2222-2222-222222222222',
  'approval_origin','standalone','direction',direction,'coin',coin,'coin_asset',coin_asset,
  'amount_in',350,'shown_usdc',350,'shown_out',0.0076,'bridge_fee_bps',0,
  'txc_address','txc-pocket','evm_address','evm-pocket','coin_address','coin-pocket')) AS r FROM inputs
), approvals AS (
 SELECT r, jsonb_populate_record(NULL::public.send_approvals, jsonb_build_object(
  'id',(r).approval_id,'user_id',(r).user_id,'link_id',(r).link_id,'purpose','swap_out','ref_id',(r).id,
  'leg','tsd_route:'||(r).direction,'asset',CASE WHEN (r).direction='buy' THEN 'TSD' ELSE (r).coin END,
  'amount',(r).amount_in,'from_address',CASE WHEN (r).direction='buy' THEN (r).txc_address ELSE (r).coin_address END,
  'to_address',CASE WHEN (r).direction='buy' THEN (r).coin_address ELSE (r).txc_address END,
  'needs_pin',false,'needs_tap',true,'tap_verified_at',now(),'meta',public.tsd_approval_terms(r))) AS a FROM routes
), cases(label,rpatch,apatch,want) AS (VALUES
 ('matching owner tap','{}'::jsonb,'{}'::jsonb,true),
 ('wrong owner','{}','{"user_id":"55555555-5555-5555-5555-555555555555"}',false),
 ('wrong link','{}','{"link_id":"55555555-5555-5555-5555-555555555555"}',false),
 ('wrong route','{}','{"ref_id":"55555555-5555-5555-5555-555555555555"}',false),
 ('wrong amount','{}','{"amount":351}',false),
 ('wrong asset','{}','{"asset":"ETH"}',false),
 ('wrong destination','{}','{"to_address":"outside"}',false),
 ('changed price','{"shown_out":0.0001}','{}',false),
 ('changed fee ceiling','{"bridge_fee_bps":100}','{}',false),
 ('missing tap','{}','{"tap_verified_at":null}',false),
 ('both requires PIN','{}','{"needs_pin":true}',false),
 ('neither factor','{}','{"needs_tap":false}',false),
 ('legacy is not consent','{"approval_origin":"legacy"}','{}',false),
 ('forged parent is not consent','{"parent_id":"55555555-5555-5555-5555-555555555555"}','{}',false),
 ('AI switch is not consent','{"ai_move_id":"55555555-5555-5555-5555-555555555555"}','{}',false),
 ('approval error','{}','{"error":"cancelled"}',false),
 ('missing terms','{}','{"meta":{}}',false)
)
SELECT (r).direction,(r).coin,label,
 public.tsd_approval_matches(jsonb_populate_record(NULL::public.tsd_routes,to_jsonb(r)||rpatch),
 jsonb_populate_record(NULL::public.send_approvals,to_jsonb(a)||apatch))=want AS passed
FROM approvals CROSS JOIN cases ORDER BY direction,coin,label
 ) LOOP
  IF result_row.passed IS DISTINCT FROM true THEN RAISE EXCEPTION 'TSD predicate failed: % % %',result_row.direction,result_row.coin,result_row.label; END IF;
  n:=n+1;
 END LOOP;
 IF n<>51 THEN RAISE EXCEPTION 'Expected 51 predicate cases, got %',n; END IF;
END $check$;
DO $check$
DECLARE r public.tsd_routes; a public.send_approvals;
BEGIN
 r:=jsonb_populate_record(NULL::public.tsd_routes,'{"id":"11111111-1111-1111-1111-111111111111","user_id":"33333333-3333-3333-3333-333333333333","link_id":"44444444-4444-4444-4444-444444444444","approval_id":"22222222-2222-2222-2222-222222222222","approval_origin":"standalone","direction":"buy","coin":"BTC","coin_asset":"BTC.BTC","amount_in":350,"shown_usdc":350,"shown_out":0.0076,"bridge_fee_bps":0,"txc_address":"txc-pocket","evm_address":"evm-pocket","coin_address":"coin-pocket"}');
 a:=jsonb_populate_record(NULL::public.send_approvals,jsonb_build_object('id',r.approval_id,'user_id',r.user_id,'link_id',r.link_id,'purpose','swap_out','ref_id',r.id,'leg','tsd_route:buy','asset','TSD','amount',350,'from_address',r.txc_address,'to_address',r.coin_address,'needs_pin',false,'needs_tap',true,'tap_verified_at',now(),'meta',public.tsd_approval_terms(r),'status','used','used_at',now(),'error','later broadcast error'));
 IF NOT public.tsd_approval_matches(r,a) THEN RAISE EXCEPTION 'Consumed error erased consent'; END IF;
 a.status:='approved'; a.used_at:=NULL;
 IF public.tsd_approval_matches(r,a) THEN RAISE EXCEPTION 'Error-bearing unconsumed approval passed'; END IF;
 a.status:='used'; a.used_at:=now(); a.amount:=351;
 IF public.tsd_approval_matches(r,a) THEN RAISE EXCEPTION 'Consumed approval terms changed'; END IF;
END $check$;
