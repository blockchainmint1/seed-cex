CREATE TABLE public.admin_member_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 actor_id uuid NOT NULL,
 user_id uuid NOT NULL,
 request_id uuid NOT NULL UNIQUE,
 channel text NOT NULL CHECK (channel IN ('email','telegram')),
 subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 120),
 message text NOT NULL CHECK (length(message) BETWEEN 1 AND 2000),
 created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.admin_member_messages TO service_role;
ALTER TABLE public.admin_member_messages ENABLE ROW LEVEL SECURITY;
CREATE INDEX admin_member_messages_actor ON public.admin_member_messages(actor_id, created_at);
CREATE FUNCTION public.admin_member_messages_append_only() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$ BEGIN RAISE EXCEPTION 'Admin message log is append-only'; END $$;
CREATE TRIGGER admin_member_messages_history BEFORE UPDATE OR DELETE ON public.admin_member_messages FOR EACH ROW EXECUTE FUNCTION public.admin_member_messages_append_only();

-- Returns 'ok', 'duplicate' or 'cap'. Cap: 50 per admin per 24 hours.
CREATE FUNCTION public.log_admin_member_message(_actor uuid,_user uuid,_request uuid,_channel text,_subject text,_message text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=_actor AND role='admin') THEN RAISE EXCEPTION 'Admin required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('admin-msg:' || _actor::text));
 IF EXISTS(SELECT 1 FROM public.admin_member_messages WHERE request_id=_request) THEN RETURN 'duplicate'; END IF;
 IF (SELECT count(*) FROM public.admin_member_messages WHERE actor_id=_actor AND created_at > now()-interval '24 hours') >= 50 THEN RETURN 'cap'; END IF;
 INSERT INTO public.admin_member_messages(actor_id,user_id,request_id,channel,subject,message) VALUES(_actor,_user,_request,_channel,_subject,_message);
 RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION public.log_admin_member_message(uuid,uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.log_admin_member_message(uuid,uuid,uuid,text,text,text) TO service_role;

-- WG1: reviewed way out of needs_review.
CREATE TABLE public.txc_gift_review_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 gift_id uuid NOT NULL REFERENCES public.txc_welcome_gifts(id),
 actor_id uuid NOT NULL,
 action text NOT NULL CHECK (action IN ('rebroadcast','cancel')),
 from_status text NOT NULL,
 note text NOT NULL CHECK (length(note) BETWEEN 3 AND 500),
 created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.txc_gift_review_events TO service_role;
ALTER TABLE public.txc_gift_review_events ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER txc_gift_review_history BEFORE UPDATE OR DELETE ON public.txc_gift_review_events FOR EACH ROW EXECUTE FUNCTION public.txc_gift_append_only();

CREATE OR REPLACE FUNCTION public.txc_gift_history_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
 IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Gift history cannot be deleted'; END IF;
 IF ROW(NEW.id,NEW.user_id,NEW.hm_member_id,NEW.link_id,NEW.to_address,NEW.amount_sats,NEW.created_at) IS DISTINCT FROM ROW(OLD.id,OLD.user_id,OLD.hm_member_id,OLD.link_id,OLD.to_address,OLD.amount_sats,OLD.created_at) THEN RAISE EXCEPTION 'Gift recipient and terms are permanent'; END IF;
 IF OLD.claim_token IS NOT NULL AND ROW(NEW.claim_token,NEW.claimed_at) IS DISTINCT FROM ROW(OLD.claim_token,OLD.claimed_at) THEN RAISE EXCEPTION 'Gift claim is permanent'; END IF;
 IF OLD.unsigned_hex IS NOT NULL AND ROW(NEW.unsigned_hex,NEW.funding_address,NEW.fee_sats) IS DISTINCT FROM ROW(OLD.unsigned_hex,OLD.funding_address,OLD.fee_sats) THEN RAISE EXCEPTION 'Gift transaction terms are permanent'; END IF;
 IF OLD.raw_hex IS NOT NULL AND ROW(NEW.raw_hex,NEW.txid) IS DISTINCT FROM ROW(OLD.raw_hex,OLD.txid) THEN RAISE EXCEPTION 'Gift send evidence is permanent'; END IF;
 IF NEW.status <> OLD.status AND NOT (
 (OLD.status='pending' AND NEW.status IN ('signing','cancelled')) OR
 (OLD.status='signing' AND NEW.status IN ('signed','needs_review')) OR
 (OLD.status='signed' AND NEW.status IN ('sent','confirmed','needs_review')) OR
 (OLD.status='sent' AND NEW.status IN ('confirmed','needs_review')) OR
 -- Reviewed exits only (resolve_txc_gift_review): resend saved bytes, or cancel a never-signed gift.
 (OLD.status='needs_review' AND NEW.status='sent' AND OLD.raw_hex IS NOT NULL) OR
 (OLD.status IN ('needs_review','signing') AND NEW.status='cancelled' AND OLD.raw_hex IS NULL AND NEW.raw_hex IS NULL)
 ) THEN RAISE EXCEPTION 'Gift cannot be restarted'; END IF;
 IF NEW.status IN ('signed','sent','confirmed') AND (NEW.raw_hex IS NULL OR NEW.txid IS NULL OR NEW.unsigned_hex IS NULL) THEN RAISE EXCEPTION 'Gift transaction evidence required'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION public.resolve_txc_gift_review(_actor uuid,_id uuid,_action text,_note text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g public.txc_welcome_gifts;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=_actor AND role='admin') THEN RAISE EXCEPTION 'Admin required'; END IF;
 IF _note IS NULL OR length(trim(_note)) < 3 THEN RAISE EXCEPTION 'Write a short note explaining the decision'; END IF;
 SELECT * INTO g FROM public.txc_welcome_gifts WHERE id=_id FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 -- A 'signing' row only counts as stuck after 30 minutes, so a live callback is never interrupted.
 IF NOT (g.status='needs_review' OR (g.status='signing' AND g.claimed_at < now()-interval '30 minutes')) THEN RAISE EXCEPTION 'This gift is not waiting for review'; END IF;
 IF _action='rebroadcast' THEN
  IF g.status<>'needs_review' OR g.raw_hex IS NULL OR g.txid IS NULL THEN RAISE EXCEPTION 'No saved transaction to resend'; END IF;
  UPDATE public.txc_welcome_gifts SET status='sent',error_note='Reviewed: resending the same saved transaction.' WHERE id=g.id;
 ELSIF _action='cancel' THEN
  IF g.raw_hex IS NOT NULL THEN RAISE EXCEPTION 'A signed gift can only be resent, never cancelled'; END IF;
  UPDATE public.txc_welcome_gifts SET status='cancelled',error_note='Reviewed and cancelled: never signed, nothing was sent.' WHERE id=g.id;
 ELSE RAISE EXCEPTION 'Unknown review action'; END IF;
 INSERT INTO public.txc_gift_review_events(gift_id,actor_id,action,from_status,note) VALUES(g.id,_actor,_action,g.status,left(trim(_note),500));
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.resolve_txc_gift_review(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_txc_gift_review(uuid,uuid,text,text) TO service_role;

-- XC3: token_out in the same insert.
CREATE OR REPLACE FUNCTION public.reserve_wrapped_chain(_row jsonb)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _user uuid := (_row->>'user_id')::uuid; _id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('wrapped_chain:' || _user::text));
  UPDATE public.wrapped_chains SET status = 'expired', error = COALESCE(error, 'Not approved in time. Nothing was sent.'), updated_at = now()
   WHERE user_id = _user AND status = 'awaiting_approval' AND created_at < now() - interval '15 minutes';
  IF (SELECT count(*) FROM public.wrapped_chains WHERE user_id = _user AND status NOT IN ('done','failed','kept_mid','declined','expired','cancelled')) >= 10 THEN
    RAISE EXCEPTION 'You already have 10 wrapped-coin swaps on their way. Wait for one to finish.';
  END IF;
  INSERT INTO public.wrapped_chains (user_id, link_id, direction, coin, pocket, txc_address, amount_in, amount_usd, shown_out, min_out, slippage_bps, token_in, pre_coin, pre_protocol, token_out)
  VALUES (_user, (_row->>'link_id')::uuid, _row->>'direction', _row->>'coin', lower(_row->>'pocket'), _row->>'txc_address',
          (_row->>'amount_in')::numeric, (_row->>'amount_usd')::numeric, (_row->>'shown_out')::numeric, (_row->>'min_out')::numeric, (_row->>'slippage_bps')::int,
          lower(COALESCE(NULLIF(_row->>'token_in', ''), 'tsd')), NULLIF(_row->>'pre_coin', ''), NULLIF(_row->>'pre_protocol', ''), lower(NULLIF(_row->>'token_out', '')))
  RETURNING id INTO _id;
  RETURN _id;
END $function$;