CREATE TABLE public.txc_gift_settings (
 id boolean PRIMARY KEY DEFAULT true CHECK (id),
 enabled boolean NOT NULL DEFAULT false,
 daily_budget_txc integer NOT NULL DEFAULT 0 CHECK (daily_budget_txc >= 0),
 eligible_since timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.txc_gift_settings TO service_role;
ALTER TABLE public.txc_gift_settings ENABLE ROW LEVEL SECURITY;
INSERT INTO public.txc_gift_settings (id) VALUES (true);

CREATE TABLE public.txc_welcome_gifts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL UNIQUE,
 hm_member_id uuid UNIQUE,
 link_id uuid NOT NULL REFERENCES public.hme_links(id),
 to_address text NOT NULL UNIQUE CHECK (length(to_address) BETWEEN 26 AND 40),
 amount_sats bigint NOT NULL DEFAULT 100000000 CHECK (amount_sats = 100000000),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','signing','signed','sent','confirmed','needs_review','cancelled')),
 claim_token uuid UNIQUE,
 claimed_at timestamptz,
 funding_address text,
 unsigned_hex text,
 raw_hex text,
 txid text UNIQUE CHECK (txid IS NULL OR txid ~ '^[0-9a-f]{64}$'),
 fee_sats bigint CHECK (fee_sats BETWEEN 0 AND 1000000),
 error_note text,
 created_at timestamptz NOT NULL DEFAULT now(),
 confirmed_at timestamptz
);
GRANT ALL ON public.txc_welcome_gifts TO service_role;
ALTER TABLE public.txc_welcome_gifts ENABLE ROW LEVEL SECURITY;
CREATE INDEX txc_gifts_pending ON public.txc_welcome_gifts(created_at) WHERE status = 'pending';

CREATE TABLE public.txc_gift_inputs (
 txid text NOT NULL CHECK (txid ~ '^[0-9a-f]{64}$'),
 vout integer NOT NULL CHECK (vout >= 0),
 gift_id uuid NOT NULL REFERENCES public.txc_welcome_gifts(id),
 PRIMARY KEY (txid, vout)
);
GRANT ALL ON public.txc_gift_inputs TO service_role;
ALTER TABLE public.txc_gift_inputs ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.txc_gift_setting_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 actor_id uuid NOT NULL,
 enabled boolean NOT NULL,
 daily_budget_txc integer NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.txc_gift_setting_events TO service_role;
ALTER TABLE public.txc_gift_setting_events ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.txc_gift_history_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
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
 (OLD.status='sent' AND NEW.status IN ('confirmed','needs_review'))
 ) THEN RAISE EXCEPTION 'Gift cannot be restarted'; END IF;
 IF NEW.status IN ('signed','sent','confirmed') AND (NEW.raw_hex IS NULL OR NEW.txid IS NULL OR NEW.unsigned_hex IS NULL) THEN RAISE EXCEPTION 'Gift transaction evidence required'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER txc_gift_history BEFORE UPDATE OR DELETE ON public.txc_welcome_gifts FOR EACH ROW EXECUTE FUNCTION public.txc_gift_history_guard();
CREATE FUNCTION public.txc_gift_append_only() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$ BEGIN RAISE EXCEPTION 'Gift audit rows are append-only'; END $$;
CREATE TRIGGER txc_gift_inputs_history BEFORE UPDATE OR DELETE ON public.txc_gift_inputs FOR EACH ROW EXECUTE FUNCTION public.txc_gift_append_only();
CREATE TRIGGER txc_gift_settings_history BEFORE UPDATE OR DELETE ON public.txc_gift_setting_events FOR EACH ROW EXECUTE FUNCTION public.txc_gift_append_only();

CREATE FUNCTION public.queue_txc_welcome_gift() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE l public.hme_links; h uuid;
BEGIN
 IF NEW.coin <> 'TXC' THEN RETURN NEW; END IF;
 SELECT * INTO l FROM public.hme_links WHERE id=NEW.link_id AND user_id=NEW.user_id AND status='active';
 IF NOT FOUND OR l.created_at < (SELECT eligible_since FROM public.txc_gift_settings WHERE id) THEN RETURN NEW; END IF;
 IF EXISTS (SELECT 1 FROM public.hme_links WHERE user_id=NEW.user_id AND id<>NEW.link_id) THEN RETURN NEW; END IF;
 SELECT hm_member_id INTO h FROM public.profiles WHERE id=NEW.user_id;
 IF NOT FOUND THEN RETURN NEW; END IF;
 INSERT INTO public.txc_welcome_gifts(user_id,hm_member_id,link_id,to_address) VALUES(NEW.user_id,h,NEW.link_id,NEW.address) ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.queue_txc_welcome_gift() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER queue_txc_gift AFTER INSERT ON public.pocket_addresses FOR EACH ROW EXECUTE FUNCTION public.queue_txc_welcome_gift();

CREATE FUNCTION public.save_txc_gift_settings(_actor uuid,_enabled boolean,_daily_budget integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=_actor AND role='admin') THEN RAISE EXCEPTION 'Admin required'; END IF;
 IF _daily_budget < 0 OR (_enabled AND _daily_budget=0) THEN RAISE EXCEPTION 'A positive daily gift budget is required'; END IF;
 UPDATE public.txc_gift_settings SET enabled=_enabled,daily_budget_txc=_daily_budget,updated_at=now() WHERE id;
 INSERT INTO public.txc_gift_setting_events(actor_id,enabled,daily_budget_txc) VALUES(_actor,_enabled,_daily_budget);
END $$;
REVOKE ALL ON FUNCTION public.save_txc_gift_settings(uuid,boolean,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_txc_gift_settings(uuid,boolean,integer) TO service_role;

CREATE FUNCTION public.claim_txc_welcome_gift() RETURNS SETOF public.txc_welcome_gifts LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.txc_gift_settings; g public.txc_welcome_gifts;
BEGIN
 SELECT * INTO s FROM public.txc_gift_settings WHERE id FOR UPDATE;
 IF NOT s.enabled OR s.daily_budget_txc <= 0 THEN RETURN; END IF;
 IF EXISTS(SELECT 1 FROM public.txc_welcome_gifts WHERE status IN ('signing','signed','sent','needs_review')) THEN RETURN; END IF;
 IF (SELECT count(*) FROM public.txc_welcome_gifts WHERE claimed_at > now()-interval '24 hours') >= s.daily_budget_txc THEN RETURN; END IF;
 SELECT * INTO g FROM public.txc_welcome_gifts WHERE status='pending' ORDER BY created_at LIMIT 1 FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM 1 FROM public.hme_links WHERE id=g.link_id AND user_id=g.user_id AND status='active' FOR UPDATE;
 IF NOT FOUND THEN UPDATE public.txc_welcome_gifts SET status='cancelled',error_note='Wallet link is no longer active' WHERE id=g.id; RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.pocket_addresses WHERE link_id=g.link_id AND user_id=g.user_id AND coin='TXC' AND address=g.to_address) THEN RAISE EXCEPTION 'Gift receive address mismatch'; END IF;
 RETURN QUERY UPDATE public.txc_welcome_gifts SET status='signing',claim_token=gen_random_uuid(),claimed_at=now(),error_note=NULL WHERE id=g.id RETURNING *;
END $$;
REVOKE ALL ON FUNCTION public.claim_txc_welcome_gift() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_txc_welcome_gift() TO service_role;

CREATE FUNCTION public.prepare_txc_gift(_id uuid,_claim uuid,_funding text,_unsigned text,_fee bigint,_inputs jsonb) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g public.txc_welcome_gifts; i jsonb;
BEGIN
 SELECT * INTO g FROM public.txc_welcome_gifts WHERE id=_id AND claim_token=_claim AND status='signing' AND unsigned_hex IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM public.txc_gift_settings WHERE id AND enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Gift payments paused'; END IF;
 PERFORM 1 FROM public.hme_links WHERE id=g.link_id AND user_id=g.user_id AND status='active' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Wallet link no longer active'; END IF;
 IF _funding=g.to_address OR _unsigned !~ '^([0-9a-f]{2})+$' OR _fee NOT BETWEEN 0 AND 1000000 OR jsonb_array_length(_inputs) NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'Invalid gift transaction'; END IF;
 FOR i IN SELECT value FROM jsonb_array_elements(_inputs) LOOP
 INSERT INTO public.txc_gift_inputs(txid,vout,gift_id) VALUES(i->>'txid',(i->>'vout')::integer,g.id);
 END LOOP;
 UPDATE public.txc_welcome_gifts SET funding_address=_funding,unsigned_hex=_unsigned,fee_sats=_fee WHERE id=g.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.prepare_txc_gift(uuid,uuid,text,text,bigint,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_txc_gift(uuid,uuid,text,text,bigint,jsonb) TO service_role;

CREATE FUNCTION public.record_txc_gift_send(_id uuid,_claim uuid,_raw text,_txid text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g public.txc_welcome_gifts;
BEGIN
 SELECT * INTO g FROM public.txc_welcome_gifts WHERE id=_id AND claim_token=_claim AND status='signing' AND unsigned_hex IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM public.txc_gift_settings WHERE id AND enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Gift payments paused'; END IF;
 PERFORM 1 FROM public.hme_links WHERE id=g.link_id AND user_id=g.user_id AND status='active' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Wallet link no longer active'; END IF;
 IF _raw !~ '^([0-9a-f]{2})+$' OR _txid !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Invalid send evidence'; END IF;
 UPDATE public.txc_welcome_gifts SET raw_hex=_raw,txid=_txid,status='signed' WHERE id=g.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.record_txc_gift_send(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_txc_gift_send(uuid,uuid,text,text) TO service_role;