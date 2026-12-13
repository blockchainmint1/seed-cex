CREATE TABLE public.token_launches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, link_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('fixed','managed')), ecosystem integer NOT NULL DEFAULT 1 CHECK(ecosystem=1),
 name text NOT NULL, category text NOT NULL DEFAULT '', subcategory text NOT NULL DEFAULT '', url text NOT NULL DEFAULT '', data text NOT NULL DEFAULT '',
 divisible boolean NOT NULL, initial_supply text NOT NULL, terms_hash text NOT NULL, issuer_address text NOT NULL,
 status text NOT NULL DEFAULT 'awaiting_approval' CHECK(status IN ('awaiting_approval','signing','sent','confirmed','failed','declined','expired','cancelled')),
 approval_id uuid, property_id bigint, creation_txid text, creation_hex text, creation_fee_txc numeric(30,8),
 payload_hex text, error text, working_until timestamptz, sent_at timestamptz, confirmed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX token_launches_one_open ON public.token_launches(user_id) WHERE status IN ('awaiting_approval','signing','sent');
CREATE UNIQUE INDEX token_launches_creation_txid_unique ON public.token_launches(creation_txid) WHERE creation_txid IS NOT NULL;
CREATE INDEX token_launches_open_idx ON public.token_launches(status,working_until) WHERE status IN ('awaiting_approval','signing','sent');
CREATE INDEX token_launches_member_idx ON public.token_launches(user_id,created_at DESC);
GRANT ALL ON public.token_launches TO service_role;
ALTER TABLE public.token_launches ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.token_launches_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Token launch records are permanent'; END IF;
 IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.link_id IS DISTINCT FROM OLD.link_id OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.ecosystem IS DISTINCT FROM OLD.ecosystem OR NEW.name IS DISTINCT FROM OLD.name OR NEW.category IS DISTINCT FROM OLD.category OR NEW.subcategory IS DISTINCT FROM OLD.subcategory OR NEW.url IS DISTINCT FROM OLD.url OR NEW.data IS DISTINCT FROM OLD.data OR NEW.divisible IS DISTINCT FROM OLD.divisible OR NEW.initial_supply IS DISTINCT FROM OLD.initial_supply OR NEW.terms_hash IS DISTINCT FROM OLD.terms_hash OR NEW.issuer_address IS DISTINCT FROM OLD.issuer_address THEN RAISE EXCEPTION 'Approved token terms cannot change'; END IF;
 IF (OLD.creation_txid IS NOT NULL AND NEW.creation_txid IS DISTINCT FROM OLD.creation_txid) OR (OLD.creation_hex IS NOT NULL AND NEW.creation_hex IS DISTINCT FROM OLD.creation_hex) OR (OLD.payload_hex IS NOT NULL AND NEW.payload_hex IS DISTINCT FROM OLD.payload_hex) OR (OLD.property_id IS NOT NULL AND NEW.property_id IS DISTINCT FROM OLD.property_id) THEN RAISE EXCEPTION 'Token launch evidence cannot change'; END IF;
 IF NEW.status IN ('declined','expired','cancelled') AND (NEW.creation_txid IS NOT NULL OR NEW.creation_hex IS NOT NULL) THEN RAISE EXCEPTION 'A signed token launch cannot be called unsigned'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER token_launches_guard BEFORE UPDATE OR DELETE ON public.token_launches FOR EACH ROW EXECUTE FUNCTION public.token_launches_guard();

CREATE FUNCTION public.token_launch_capacity_release() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 UPDATE public.asset_capacity_holds SET released_at=now(),release_reason='Token launch final: '||NEW.status
 WHERE owner_kind='token_launch' AND owner_id=NEW.id AND released_at IS NULL;
 RETURN NEW;
END $$;
CREATE TRIGGER token_launch_capacity_release AFTER UPDATE OF status ON public.token_launches FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('confirmed','failed','declined','expired','cancelled')) EXECUTE FUNCTION public.token_launch_capacity_release();

ALTER TABLE public.send_approvals DROP CONSTRAINT send_approvals_purpose_check;
ALTER TABLE public.send_approvals ADD CONSTRAINT send_approvals_purpose_check CHECK (purpose = ANY (ARRAY['trade_leg','p2p_release','swap_out','dex_swap','withdrawal','two_step','loan_collateral','loan_funding','loan_repay','order','relay_swap','hype_chain','wrapped_chain','token_launch']));