-- Rollback-only lifecycle regressions for TP1 review findings. No lasting records or payments.
DO $$
DECLARE
 uid uuid:=gen_random_uuid(); lid uuid:=gen_random_uuid(); rid uuid; aid uuid; rev uuid;
 did uuid; dap uuid; wid uuid; wap uuid; hid uuid; hap uuid;
 pid uuid:=gen_random_uuid(); cid uuid:=gen_random_uuid(); mid uuid:=gen_random_uuid();
 r public.tsd_routes; rejected boolean; allowed boolean;
BEGIN
 -- Revised buy: approval -> child reservation -> broadcast evidence -> terminal record.
 rid:=gen_random_uuid(); aid:=gen_random_uuid(); rev:=gen_random_uuid();
 INSERT INTO public.tsd_routes(id,user_id,link_id,direction,coin,coin_asset,amount_in,amount_usd,shown_usdc,shown_out,txc_address,evm_address,coin_address)
 VALUES(rid,uid,lid,'buy','BTC','BTC.BTC',350,350,346.5,0.0076,'txc-test','0x0000000000000000000000000000000000000001','btc-test') RETURNING * INTO r;
 INSERT INTO public.send_approvals(id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,status,used_at,expires_at,needs_tap,tap_verified_at,meta)
 VALUES(aid,uid,lid,'swap_out',rid,'tsd_route:buy','TSD',350,'txc-test','btc-test','used',now(),now()+interval '15 minutes',true,now(),public.tsd_approval_terms(r));
 UPDATE public.tsd_routes SET approval_id=aid,authorized_at=now(),stage='bridging',tsd_txid='rollback-buy-txid',usdc_amount=346.5 WHERE id=rid;
 UPDATE public.tsd_routes SET stage='needs_ok',fresh_out=0.0072,resume_stage='swapping' WHERE id=rid;
 SELECT * INTO r FROM public.tsd_routes WHERE id=rid; r.approved_fresh_out:=0.0072;
 INSERT INTO public.send_approvals(id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,expires_at,needs_tap,tap_verified_at,meta)
 VALUES(rev,uid,lid,'swap_out',rid,'tsd_route:revision','USDC',346.5,'0x0000000000000000000000000000000000000001','btc-test',now()+interval '15 minutes',true,now(),public.tsd_revision_terms(r));
 UPDATE public.tsd_routes SET revision_approval_id=rev,approved_fresh_out=0.0072 WHERE id=rid;
 UPDATE public.send_approvals SET status='approved' WHERE id=rev;
 IF NOT public.authorize_tsd_route(rid,uid) THEN RAISE EXCEPTION 'TEST FAILED: revised buy did not authorize'; END IF;
 UPDATE public.tsd_routes SET stage='gas_pending',gas_txid='rollback-revised-buy-gas',resume_stage='swapping' WHERE id=rid;
 UPDATE public.tsd_routes SET gas_confirmed_at=now(),stage='swapping',gas_txid=NULL,resume_stage=NULL WHERE id=rid;
 UPDATE public.tsd_routes SET stage='swap_sent',swap_send_id=gen_random_uuid() WHERE id=rid;
 UPDATE public.tsd_routes SET stage='done',amount_out=0.0071 WHERE id=rid;

 -- Revised sell: swapping -> child -> minting -> bridge monitoring -> terminal record.
 rid:=gen_random_uuid(); aid:=gen_random_uuid(); rev:=gen_random_uuid();
 INSERT INTO public.tsd_routes(id,user_id,link_id,direction,coin,coin_asset,amount_in,amount_usd,shown_usdc,shown_out,txc_address,evm_address,coin_address)
 VALUES(rid,uid,lid,'sell','BTC','BTC.BTC',0.01,350,346.5,343.035,'txc-test','0x0000000000000000000000000000000000000001','btc-test') RETURNING * INTO r;
 INSERT INTO public.send_approvals(id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,status,used_at,expires_at,needs_tap,tap_verified_at,meta)
 VALUES(aid,uid,lid,'swap_out',rid,'tsd_route:sell','BTC',0.01,'btc-test','txc-test','used',now(),now()+interval '15 minutes',true,now(),public.tsd_approval_terms(r));
 UPDATE public.tsd_routes SET approval_id=aid,authorized_at=now(),stage='needs_ok',fresh_out=340,resume_stage='swapping' WHERE id=rid;
 SELECT * INTO r FROM public.tsd_routes WHERE id=rid; r.approved_fresh_out:=340;
 INSERT INTO public.send_approvals(id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,expires_at,needs_tap,tap_verified_at,meta)
 VALUES(rev,uid,lid,'swap_out',rid,'tsd_route:revision','BTC',0.01,'btc-test','0x0000000000000000000000000000000000000001',now()+interval '15 minutes',true,now(),public.tsd_revision_terms(r));
 UPDATE public.tsd_routes SET revision_approval_id=rev,approved_fresh_out=340 WHERE id=rid;
 UPDATE public.send_approvals SET status='approved' WHERE id=rev;
 IF NOT public.authorize_tsd_route(rid,uid) THEN RAISE EXCEPTION 'TEST FAILED: revised sell did not authorize'; END IF;
 UPDATE public.tsd_routes SET stage='swap_sent',swap_send_id=gen_random_uuid() WHERE id=rid;
 UPDATE public.tsd_routes SET stage='gas_pending',gas_txid='rollback-revised-sell-gas',resume_stage='minting' WHERE id=rid;
 UPDATE public.tsd_routes SET gas_confirmed_at=now(),stage='minting',gas_txid=NULL,resume_stage=NULL,usdc_amount=340 WHERE id=rid;
 UPDATE public.tsd_routes SET usdc_txid='rollback-sell-usdc-txid' WHERE id=rid;
 UPDATE public.tsd_routes SET stage='bridging' WHERE id=rid;
 UPDATE public.tsd_routes SET stage='done',amount_out=336.6 WHERE id=rid;

 -- AI shutoff after broadcast: provenance and monitoring survive, new payment does not.
 INSERT INTO public.ai_plans(id,user_id,name,settings,commit_tsd,execute) VALUES(pid,uid,'Rollback lifecycle','{}',1000,true);
 INSERT INTO public.ai_plan_checks(id,plan_id,user_id,day,suggestion,message,exec_status) VALUES(cid,pid,uid,current_date,'{}','Rollback lifecycle','waiting');
 INSERT INTO public.ai_plan_moves(id,check_id,plan_id,user_id,seq,side,coin_id,swap_coin,usd,amount,status) VALUES(mid,cid,pid,uid,0,'buy','bitcoin','BTC',350,350,'starting');
 rid:=gen_random_uuid();
 INSERT INTO public.tsd_routes(id,user_id,link_id,direction,coin,coin_asset,amount_in,amount_usd,shown_usdc,shown_out,txc_address,evm_address,coin_address)
 VALUES(rid,uid,lid,'buy','BTC','BTC.BTC',350,350,346.5,0.0076,'txc-test','0x0000000000000000000000000000000000000001','btc-test');
 UPDATE public.tsd_routes SET approval_origin='ai',ai_move_id=mid WHERE id=rid;
 UPDATE public.ai_plan_checks SET exec_status='approved',exec_decided_at=now(),exec_decided_via='site' WHERE id=cid;
 UPDATE public.ai_plan_moves SET route_id=rid,status='running' WHERE id=mid;
 IF NOT public.authorize_tsd_route(rid,uid) THEN RAISE EXCEPTION 'TEST FAILED: approved AI route did not authorize'; END IF;
 UPDATE public.tsd_routes SET stage='bridging',tsd_txid='rollback-ai-txid' WHERE id=rid;
 UPDATE public.tsd_routes SET stage='gas_pending',gas_txid='rollback-ai-gas',resume_stage='swapping' WHERE id=rid;
 UPDATE public.ai_plans SET execute=false WHERE id=pid;
 IF NOT public.tsd_route_authorized(rid,uid) THEN RAISE EXCEPTION 'TEST FAILED: AI shutoff erased durable provenance'; END IF;
 IF public.tsd_route_payment_allowed(rid,uid) THEN RAISE EXCEPTION 'TEST FAILED: AI shutoff allowed a new payment'; END IF;
 UPDATE public.tsd_routes SET usdc_amount=346.5,bridge_out_txid='rollback-ai-payout',gas_confirmed_at=now(),error='Recorded; execution off' WHERE id=rid;
 rejected:=false;
 BEGIN UPDATE public.tsd_routes SET stage='swapping',gas_txid=NULL,resume_stage=NULL WHERE id=rid; EXCEPTION WHEN raise_exception THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'TEST FAILED: AI shutoff entered a new payment stage'; END IF;
 UPDATE public.tsd_routes SET stage='refunded',error='Rollback terminal monitoring' WHERE id=rid;

 -- Direct pool sale: actual USDC proceeds and EVM coin_address authorize the bridge child.
 did:=gen_random_uuid(); dap:=gen_random_uuid(); rid:=gen_random_uuid();
 INSERT INTO public.send_approvals(id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,status,used_at,expires_at,needs_tap,tap_verified_at)
 VALUES(dap,uid,lid,'dex_swap',did,'dex:ethereum','TEST',10,'0x0000000000000000000000000000000000000001','0x0000000000000000000000000000000000000001','used',now(),now()+interval '15 minutes',true,now());
 INSERT INTO public.dex_swaps(id,user_id,link_id,network,from_address,tsd_side,tsd_address,bridge_fee_bps,token_in,token_out,symbol_in,symbol_out,decimals_in,decimals_out,amount_in,shown_out,shown_leg_in_units,shown_leg_out_units,slippage_bps,status,approval_id,swap_txid,received_units)
 VALUES(did,uid,lid,'ethereum','0x0000000000000000000000000000000000000001','sell','txc-test',100,'0x0000000000000000000000000000000000000002','tsd','TEST','TSD',8,8,10,9.9,'1000000000','9900000',100,'minting',dap,'rollback-pool-sale','9900000');
 INSERT INTO public.tsd_routes(id,user_id,link_id,direction,coin,coin_asset,amount_in,amount_usd,shown_usdc,shown_out,bridge_fee_bps,txc_address,evm_address,coin_address,parent_id,approval_origin,approval_id)
 VALUES(rid,uid,lid,'sell','USDC','ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48',9.9,9.9,9.9,9.801,100,'txc-test','0x0000000000000000000000000000000000000001','0x0000000000000000000000000000000000000001',did,'dex',dap);
 IF NOT public.authorize_tsd_route(rid,uid) THEN RAISE EXCEPTION 'TEST FAILED: direct pool sale child did not authorize'; END IF;
 UPDATE public.tsd_routes SET stage='minting' WHERE id=rid;
 UPDATE public.dex_swaps SET status='done' WHERE id=did;

 -- Wrapped native sale: consumed native approval binds actual wrapped input and USDC proceeds.
 wid:=gen_random_uuid(); wap:=gen_random_uuid(); did:=gen_random_uuid(); rid:=gen_random_uuid();
 INSERT INTO public.send_approvals(id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,status,used_at,expires_at,needs_tap,tap_verified_at)
 VALUES(wap,uid,lid,'wrapped_chain',wid,'wrapped_chain:sell','TXC',10,'native-test','txc-test','used',now(),now()+interval '15 minutes',true,now());
 INSERT INTO public.wrapped_chains(id,user_id,link_id,direction,coin,pocket,txc_address,tsd_address,amount_in,shown_out,min_out,slippage_bps,token_in,token_out,status,approval_id)
 VALUES(wid,uid,lid,'sell','TXC','0x0000000000000000000000000000000000000001','native-test','txc-test',10,9.9,9.8,100,'0x0000000000000000000000000000000000000002','0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48','leg1',wap);
 INSERT INTO public.dex_swaps(id,user_id,link_id,network,from_address,tsd_side,tsd_address,bridge_fee_bps,token_in,token_out,symbol_in,symbol_out,decimals_in,decimals_out,amount_in,shown_out,shown_leg_in_units,shown_leg_out_units,slippage_bps,status,wrapped_chain_id,swap_txid,received_units)
 VALUES(did,uid,lid,'ethereum','0x0000000000000000000000000000000000000001','sell','txc-test',100,'0x0000000000000000000000000000000000000002','tsd','wTXC','TSD',8,8,10,9.9,'1000000000','9900000',100,'minting',wid,'rollback-wrapped-sale','9900000');
 INSERT INTO public.tsd_routes(id,user_id,link_id,direction,coin,coin_asset,amount_in,amount_usd,shown_usdc,shown_out,bridge_fee_bps,txc_address,evm_address,coin_address,parent_id,approval_origin)
 VALUES(rid,uid,lid,'sell','USDC','ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48',9.9,9.9,9.9,9.801,100,'txc-test','0x0000000000000000000000000000000000000001','0x0000000000000000000000000000000000000001',did,'dex');
 IF NOT public.authorize_tsd_route(rid,uid) THEN RAISE EXCEPTION 'TEST FAILED: wrapped native sale child did not authorize'; END IF;

 -- HYPE buy accepts only the starter's permitted 1% fresh-quote movement.
 hid:=gen_random_uuid(); hap:=gen_random_uuid(); rid:=gen_random_uuid();
 INSERT INTO public.send_approvals(id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,status,used_at,expires_at,needs_tap,tap_verified_at)
 VALUES(hap,uid,lid,'hype_chain',hid,'hype_chain:to_hype','TSD',350,'txc-test','0x0000000000000000000000000000000000000001','used',now(),now()+interval '15 minutes',true,now());
 INSERT INTO public.hype_chains(id,user_id,link_id,direction,via,coin_id,pocket,amount_in,shown_mid,shown_out,min_out,slippage_bps,status,approval_id)
 VALUES(hid,uid,lid,'to_hype','tsd','TSD','0x0000000000000000000000000000000000000001',350,100,1,0.99,100,'approved',hap);
 INSERT INTO public.tsd_routes(id,user_id,link_id,direction,coin,coin_asset,amount_in,amount_usd,shown_usdc,shown_out,txc_address,evm_address,coin_address,parent_id,approval_origin,approval_id)
 VALUES(rid,uid,lid,'buy','ETH','ETH.ETH',350,350,346.5,99,'txc-test','0x0000000000000000000000000000000000000001','0x0000000000000000000000000000000000000001',hid,'hype',hap) RETURNING * INTO r;
 IF NOT public.tsd_initial_consent(r) THEN RAISE EXCEPTION 'TEST FAILED: within-tolerance HYPE quote was refused'; END IF;
 UPDATE public.hype_chains SET shown_mid=101.0101010101 WHERE id=hid;
 SELECT * INTO r FROM public.tsd_routes WHERE id=rid;
 IF public.tsd_initial_consent(r) THEN RAISE EXCEPTION 'TEST FAILED: outside-tolerance HYPE quote was accepted'; END IF;

 RAISE EXCEPTION USING ERRCODE='P9999',MESSAGE='All rollback-only lifecycle checks passed';
EXCEPTION WHEN SQLSTATE 'P9999' THEN NULL;
END $$;
