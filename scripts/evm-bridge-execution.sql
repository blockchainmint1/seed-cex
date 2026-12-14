CREATE TABLE public.evm_bridge_transfers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, link_id uuid NOT NULL,
 provider text NOT NULL CHECK(provider IN ('circle','lifi')), tool text NOT NULL,
 origin_network text NOT NULL CHECK(origin_network IN ('ethereum','base')), destination_network text NOT NULL CHECK(destination_network IN ('ethereum','base')),
 token_in text NOT NULL, token_out text NOT NULL, from_address text NOT NULL,
 amount_in numeric(30,6) NOT NULL CHECK(amount_in>0), amount_in_units text NOT NULL,
 expected_out_units text NOT NULL, min_out_units text NOT NULL, shown_out numeric(30,6) NOT NULL,
 amount_usd numeric(30,8) NOT NULL CHECK(amount_usd>=0), terms jsonb NOT NULL, terms_hash text NOT NULL,
 status text NOT NULL DEFAULT 'awaiting_approval' CHECK(status IN ('awaiting_approval','approved','ready','origin_sent','attesting','destination_ready','destination_sent','tracking','needs_review','done','failed','declined','expired','cancelled')),
 approval_id uuid, message text, attestation text, payout_txid text, payout_units text,
 error text, claim_token uuid, working_until timestamptz, attempt_count integer NOT NULL DEFAULT 0,
 next_attempt_at timestamptz NOT NULL DEFAULT now(), step_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(origin_network<>destination_network), CHECK(amount_in_units~'^[0-9]+$'), CHECK(expected_out_units~'^[0-9]+$'), CHECK(min_out_units~'^[0-9]+$')
);
GRANT ALL ON public.evm_bridge_transfers TO service_role;
ALTER TABLE public.evm_bridge_transfers ENABLE ROW LEVEL SECURITY;
CREATE INDEX evm_bridge_member_idx ON public.evm_bridge_transfers(user_id,created_at DESC);
CREATE INDEX evm_bridge_worker_idx ON public.evm_bridge_transfers(next_attempt_at,created_at) WHERE status NOT IN ('done','failed','declined','expired','cancelled');
CREATE UNIQUE INDEX evm_bridge_payout_once ON public.evm_bridge_transfers(destination_network,payout_txid) WHERE payout_txid IS NOT NULL;

CREATE TABLE public.evm_bridge_payment_evidence (
 transfer_id uuid NOT NULL REFERENCES public.evm_bridge_transfers(id), kind text NOT NULL CHECK(kind IN ('reset','approve','origin','destination')),
 network text NOT NULL CHECK(network IN ('ethereum','base')), source_address text NOT NULL, target_address text NOT NULL,
 data text NOT NULL, value_wei text NOT NULL, gas_limit text NOT NULL, max_fee_wei text NOT NULL, max_priority_fee_wei text NOT NULL,
 nonce bigint NOT NULL, txid text NOT NULL, raw text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), rebroadcast_at timestamptz,
 PRIMARY KEY(transfer_id,kind), CHECK(length(raw)>2), CHECK(nonce>=0)
);
GRANT ALL ON public.evm_bridge_payment_evidence TO service_role;
ALTER TABLE public.evm_bridge_payment_evidence ENABLE ROW LEVEL SECURITY;
CREATE INDEX evm_bridge_evidence_transfer_idx ON public.evm_bridge_payment_evidence(transfer_id);
CREATE UNIQUE INDEX evm_bridge_txid_once ON public.evm_bridge_payment_evidence(txid);
CREATE UNIQUE INDEX evm_bridge_nonce_once ON public.evm_bridge_payment_evidence(network,lower(source_address),nonce);

CREATE FUNCTION public.evm_bridge_transfers_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Bridge transfer records are permanent'; END IF;
 IF OLD.status IN ('done','failed','declined','expired','cancelled') AND NEW.status IS DISTINCT FROM OLD.status THEN RAISE EXCEPTION 'A final bridge transfer cannot reopen'; END IF;
 IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.link_id IS DISTINCT FROM OLD.link_id OR NEW.provider IS DISTINCT FROM OLD.provider OR NEW.tool IS DISTINCT FROM OLD.tool
  OR NEW.origin_network IS DISTINCT FROM OLD.origin_network OR NEW.destination_network IS DISTINCT FROM OLD.destination_network OR NEW.token_in IS DISTINCT FROM OLD.token_in OR NEW.token_out IS DISTINCT FROM OLD.token_out OR NEW.from_address IS DISTINCT FROM OLD.from_address
  OR NEW.amount_in IS DISTINCT FROM OLD.amount_in OR NEW.amount_in_units IS DISTINCT FROM OLD.amount_in_units OR NEW.expected_out_units IS DISTINCT FROM OLD.expected_out_units OR NEW.min_out_units IS DISTINCT FROM OLD.min_out_units
  OR NEW.shown_out IS DISTINCT FROM OLD.shown_out OR NEW.amount_usd IS DISTINCT FROM OLD.amount_usd OR NEW.terms IS DISTINCT FROM OLD.terms OR NEW.terms_hash IS DISTINCT FROM OLD.terms_hash OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN RAISE EXCEPTION 'Approved bridge terms cannot change'; END IF;
 IF (OLD.approval_id IS NOT NULL AND NEW.approval_id IS DISTINCT FROM OLD.approval_id) OR (OLD.message IS NOT NULL AND NEW.message IS DISTINCT FROM OLD.message)
  OR (OLD.attestation IS NOT NULL AND NEW.attestation IS DISTINCT FROM OLD.attestation) OR (OLD.payout_txid IS NOT NULL AND NEW.payout_txid IS DISTINCT FROM OLD.payout_txid)
  OR (OLD.payout_units IS NOT NULL AND NEW.payout_units IS DISTINCT FROM OLD.payout_units) THEN RAISE EXCEPTION 'Bridge evidence cannot change'; END IF;
 IF NEW.status IN ('declined','expired','cancelled') AND EXISTS(SELECT 1 FROM public.evm_bridge_payment_evidence e WHERE e.transfer_id=OLD.id) THEN RAISE EXCEPTION 'A signed bridge cannot be called unsigned'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER evm_bridge_transfers_guard BEFORE UPDATE OR DELETE ON public.evm_bridge_transfers FOR EACH ROW EXECUTE FUNCTION public.evm_bridge_transfers_guard();

CREATE FUNCTION public.evm_bridge_evidence_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Signed bridge evidence cannot be deleted'; END IF;
 IF (to_jsonb(NEW)-'rebroadcast_at') IS DISTINCT FROM (to_jsonb(OLD)-'rebroadcast_at') THEN RAISE EXCEPTION 'Signed bridge evidence cannot change'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER evm_bridge_evidence_guard BEFORE UPDATE OR DELETE ON public.evm_bridge_payment_evidence FOR EACH ROW EXECUTE FUNCTION public.evm_bridge_evidence_guard();

CREATE FUNCTION public.evm_bridge_capacity_release() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 UPDATE public.asset_capacity_holds SET released_at=now(),release_reason='EVM bridge final: '||NEW.status WHERE owner_kind='evm_bridge' AND owner_id=NEW.id AND released_at IS NULL;
 RETURN NEW;
END $$;
CREATE TRIGGER evm_bridge_capacity_release AFTER UPDATE OF status ON public.evm_bridge_transfers FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('done','failed','declined','expired','cancelled')) EXECUTE FUNCTION public.evm_bridge_capacity_release();

CREATE FUNCTION public.reserve_evm_bridge(_row jsonb,_per_swap_max_usd numeric,_daily_max_usd numeric) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE _user uuid:=(_row->>'user_id')::uuid; _usd numeric:=(_row->>'amount_usd')::numeric; _used numeric; _id uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('evm_bridge:'||_user::text));
 IF _usd>_per_swap_max_usd THEN RAISE EXCEPTION 'This bridge is over the $% per-swap limit.',_per_swap_max_usd; END IF;
 SELECT COALESCE(sum(amount_usd),0) INTO _used FROM public.evm_bridge_transfers WHERE user_id=_user AND status NOT IN ('failed','declined','expired','cancelled') AND created_at>now()-interval '24 hours';
 IF _used+_usd>_daily_max_usd THEN RAISE EXCEPTION 'This bridge would pass the $% daily limit ($% used in the last 24 hours).',_daily_max_usd,round(_used,2); END IF;
 INSERT INTO public.evm_bridge_transfers(user_id,link_id,provider,tool,origin_network,destination_network,token_in,token_out,from_address,amount_in,amount_in_units,expected_out_units,min_out_units,shown_out,amount_usd,terms,terms_hash)
 SELECT (_row->>'user_id')::uuid,(_row->>'link_id')::uuid,_row->>'provider',_row->>'tool',_row->>'origin_network',_row->>'destination_network',_row->>'token_in',_row->>'token_out',_row->>'from_address',(_row->>'amount_in')::numeric,_row->>'amount_in_units',_row->>'expected_out_units',_row->>'min_out_units',(_row->>'shown_out')::numeric,_usd,_row->'terms',_row->>'terms_hash' RETURNING id INTO _id;
 RETURN _id;
END $$;
REVOKE ALL ON FUNCTION public.reserve_evm_bridge(jsonb,numeric,numeric) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_evm_bridge(jsonb,numeric,numeric) TO service_role;

CREATE FUNCTION public.record_evm_bridge_payment(_id uuid,_claim uuid,_kind text,_network text,_target text,_data text,_value text,_gas text,_max_fee text,_max_priority text,_nonce bigint,_txid text,_raw text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r public.evm_bridge_transfers; e public.evm_bridge_payment_evidence;
BEGIN
 SELECT * INTO r FROM public.evm_bridge_transfers WHERE id=_id FOR UPDATE;
 IF NOT FOUND OR r.claim_token IS NULL OR _claim IS DISTINCT FROM r.claim_token OR r.working_until IS NULL OR r.working_until<=clock_timestamp() THEN RAISE EXCEPTION 'Bridge worker ownership ended'; END IF;
 IF (_kind IN ('reset','approve','origin') AND r.status<>'ready') OR (_kind='destination' AND r.status<>'destination_ready') THEN RAISE EXCEPTION 'Bridge is not at this signing stage'; END IF;
 IF _network NOT IN ('ethereum','base') OR _nonce<0 OR length(_raw)<3 OR _txid!~'^0x[0-9a-fA-F]{64}$' THEN RAISE EXCEPTION 'Incomplete signed bridge evidence'; END IF;
 IF (_kind IN ('reset','approve','origin') AND _network<>r.origin_network) OR (_kind='destination' AND _network<>r.destination_network) THEN RAISE EXCEPTION 'Bridge payment is on the wrong network'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.send_approvals a WHERE a.ref_id=r.id AND a.user_id=r.user_id AND a.link_id=r.link_id AND a.purpose='evm_bridge' AND a.status='used' AND a.meta->>'termsHash'=r.terms_hash) THEN RAISE EXCEPTION 'Bridge has no matching spent owner approval'; END IF;
 SELECT * INTO e FROM public.evm_bridge_payment_evidence WHERE transfer_id=_id AND kind=_kind;
 IF FOUND THEN RETURN e.txid=_txid AND e.raw=_raw AND e.nonce=_nonce AND e.network=_network; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('signed_nonce:'||_network||':'||lower(r.from_address)||':'||_nonce::text));
 IF EXISTS(SELECT 1 FROM public.escrows WHERE sent_network=_network AND lower(sent_from)=lower(r.from_address) AND sent_nonce=_nonce)
  OR EXISTS(SELECT 1 FROM public.swap_payment_evidence WHERE network=_network AND lower(source_address)=lower(r.from_address) AND nonce=_nonce)
  OR (_network='ethereum' AND EXISTS(SELECT 1 FROM public.tsd_routes WHERE lower(evm_address)=lower(r.from_address) AND usdc_nonce=_nonce))
  OR EXISTS(SELECT 1 FROM public.evm_bridge_payment_evidence WHERE network=_network AND lower(source_address)=lower(r.from_address) AND nonce=_nonce) THEN RAISE EXCEPTION 'Nonce already carries payment evidence'; END IF;
 INSERT INTO public.evm_bridge_payment_evidence(transfer_id,kind,network,source_address,target_address,data,value_wei,gas_limit,max_fee_wei,max_priority_fee_wei,nonce,txid,raw)
 VALUES(_id,_kind,_network,r.from_address,_target,_data,_value,_gas,_max_fee,_max_priority,_nonce,_txid,_raw);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.record_evm_bridge_payment(uuid,uuid,text,text,text,text,text,text,text,text,bigint,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_evm_bridge_payment(uuid,uuid,text,text,text,text,text,text,text,text,bigint,text,text) TO service_role;

ALTER TABLE public.send_approvals DROP CONSTRAINT send_approvals_purpose_check;
ALTER TABLE public.send_approvals ADD CONSTRAINT send_approvals_purpose_check CHECK (purpose = ANY (ARRAY['trade_leg','p2p_release','swap_out','dex_swap','withdrawal','two_step','loan_collateral','loan_funding','loan_repay','order','relay_swap','hype_chain','wrapped_chain','token_launch','evm_bridge']));
