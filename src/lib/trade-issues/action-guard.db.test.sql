-- Run as the database test operator; every fixture and mutation rolls back.
-- No member data, keys, external sends or messages are used.
BEGIN;
DO $$
DECLARE
  t uuid := gen_random_uuid();
  closed_trade uuid := gen_random_uuid();
  clean_trade uuid := gen_random_uuid();
  clean_ap uuid := gen_random_uuid();
  callback_trade uuid := gen_random_uuid();
  callback_ap uuid := gen_random_uuid();
  owner uuid := gen_random_uuid();
  loser uuid := gen_random_uuid();
  ap uuid := gen_random_uuid();
  signed_ap uuid := gen_random_uuid();
  used_ap uuid := gen_random_uuid();
  arbitrary_user uuid := gen_random_uuid();
  arbitrary_link uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.trades (id,pair,is_demo,side,price,amount,status,expires_at,settle_started_at)
    VALUES (t,'TSD_TXC',true,'buy',0.1,10,'disputed',now()+interval '1 hour',now()),
           (closed_trade,'TSD_TXC',true,'buy',0.1,10,'settled',now()+interval '1 hour',now()),
           (clean_trade,'TSD_TXC',true,'buy',0.1,10,'disputed',now()+interval '1 hour',now()),
           (callback_trade,'TSD_TXC',true,'buy',0.1,10,'disputed',now()+interval '1 hour',now());
  INSERT INTO public.send_approvals (id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,status,expires_at,txid)
    VALUES (ap,arbitrary_user,arbitrary_link,'trade_leg',t,'tsd','TSD',1,'test-from','test-to','approved',now()+interval '1 hour',null),
           (signed_ap,arbitrary_user,arbitrary_link,'trade_leg',t,'txc','TXC',1,'test-from','test-to','approved',now()+interval '1 hour','test-signed-evidence'),
           (used_ap,arbitrary_user,arbitrary_link,'trade_leg',t,'isk','ISK',1,'test-from','test-to','used',now()+interval '1 hour',null),
           (clean_ap,arbitrary_user,arbitrary_link,'trade_leg',clean_trade,'tsd','TSD',1,'test-from','test-to','approved',now()+interval '1 hour',null);
  INSERT INTO public.send_approvals (id,user_id,link_id,purpose,ref_id,leg,asset,amount,from_address,to_address,status,expires_at,meta)
    VALUES (callback_ap,arbitrary_user,arbitrary_link,'trade_leg',callback_trade,'tsd','TSD',1,'test-from','test-to','approved',now()+interval '1 hour','{"finish_request":"1"}');
  IF public.resume_trade_finish_request(clean_trade,callback_ap) THEN RAISE EXCEPTION 'callback used another trade approval'; END IF;
  IF public.resume_trade_finish_request(t,ap) THEN RAISE EXCEPTION 'ordinary derived approval treated as fresh callback'; END IF;
  IF NOT public.claim_trade_issue_action(callback_trade,owner) THEN RAISE EXCEPTION 'callback trade claim failed'; END IF;
  IF NOT public.resume_trade_finish_request(callback_trade,callback_ap) THEN RAISE EXCEPTION 'live fresh callback did not restart'; END IF;
  IF public.cancel_trade_issue_approval(callback_trade,owner,callback_ap,'test') THEN RAISE EXCEPTION 'staff cancelled winning callback'; END IF;
  IF public.resume_trade_finish_request(callback_trade,callback_ap) THEN RAISE EXCEPTION 'callback restarted twice'; END IF;
  PERFORM public.release_trade_issue_action(callback_trade,owner);
  IF NOT public.claim_trade_issue_action(clean_trade,owner) THEN RAISE EXCEPTION 'independent trade blocked'; END IF;
  IF public.cancel_trade_issue_approval(clean_trade,owner,ap,'test') THEN RAISE EXCEPTION 'other trade approval cancelled'; END IF;
  IF NOT public.cancel_trade_issue_approval(clean_trade,owner,clean_ap,'test') THEN RAISE EXCEPTION 'unused owned approval not cleaned'; END IF;
  IF (SELECT status FROM public.send_approvals WHERE id=clean_ap) <> 'cancelled' THEN RAISE EXCEPTION 'cleanup did not persist'; END IF;
  IF NOT public.transition_trade_issue_action(clean_trade,owner,'timed_out') THEN RAISE EXCEPTION 'unsent call off refused'; END IF;
  PERFORM public.release_trade_issue_action(clean_trade,owner);
  IF NOT public.claim_trade_issue_action(t,owner) THEN RAISE EXCEPTION 'first owner did not claim'; END IF;
  IF public.claim_trade_issue_action(t,loser) THEN RAISE EXCEPTION 'second action claimed the same trade'; END IF;
  IF public.claim_trade_issue_action(closed_trade,loser) THEN RAISE EXCEPTION 'settled record was claimed'; END IF;
  IF public.transition_trade_issue_action(t,loser,'both_funded') THEN RAISE EXCEPTION 'loser restarted'; END IF;
  IF public.cancel_trade_issue_approval(t,loser,ap,'test') THEN RAISE EXCEPTION 'loser cancelled winner approval'; END IF;
  PERFORM public.release_trade_issue_action(t,loser);
  IF (SELECT issue_action_token FROM public.trades WHERE id=t) IS DISTINCT FROM owner THEN RAISE EXCEPTION 'loser released winner'; END IF;
  IF public.transition_trade_issue_action(t,owner,'timed_out') THEN RAISE EXCEPTION 'signed payment was called off'; END IF;
  IF public.cancel_trade_issue_approval(t,owner,signed_ap,'test') THEN RAISE EXCEPTION 'signed approval cancelled'; END IF;
  IF public.cancel_trade_issue_approval(t,owner,used_ap,'test') THEN RAISE EXCEPTION 'used approval cancelled'; END IF;
  IF public.transition_trade_issue_action(t,owner,'settled') THEN RAISE EXCEPTION 'unapproved status allowed'; END IF;
  UPDATE public.trades SET issue_action_until=now()-interval '1 second' WHERE id=t;
  IF public.transition_trade_issue_action(t,owner,'both_funded') THEN RAISE EXCEPTION 'expired owner restarted'; END IF;
  IF NOT public.claim_trade_issue_action(t,loser) THEN RAISE EXCEPTION 'expired lease not reclaimable'; END IF;
  IF public.cancel_trade_issue_approval(t,owner,ap,'test') THEN RAISE EXCEPTION 'stale owner cancelled new owner approval'; END IF;
  PERFORM public.release_trade_issue_action(t,owner);
  IF (SELECT issue_action_token FROM public.trades WHERE id=t) IS DISTINCT FROM loser THEN RAISE EXCEPTION 'stale release cleared new owner'; END IF;
  IF NOT public.transition_trade_issue_action(t,loser,'both_funded') THEN RAISE EXCEPTION 'new owner did not restart'; END IF;
  IF public.cancel_trade_issue_approval(t,loser,ap,'test') THEN RAISE EXCEPTION 'active recovery approval was cancelled'; END IF;
  IF (SELECT status FROM public.send_approvals WHERE id=ap) <> 'approved' THEN RAISE EXCEPTION 'approval did not survive'; END IF;
  PERFORM public.release_trade_issue_action(t,loser);
  IF public.claim_trade_issue_action(t,owner) THEN RAISE EXCEPTION 'active trade reclaimed'; END IF;
  IF (SELECT status FROM public.trades WHERE id=closed_trade) <> 'settled' THEN RAISE EXCEPTION 'closed trade changed'; END IF;
END $$;
ROLLBACK;