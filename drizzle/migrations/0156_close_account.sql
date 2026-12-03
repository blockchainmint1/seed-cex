ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS closed_at timestamptz;

CREATE TABLE public.closed_accounts (
  user_id uuid PRIMARY KEY,
  closed_at timestamptz NOT NULL DEFAULT now(),
  hm_member_id uuid,
  identity_kind text,
  identity_address text,
  email text,
  revoked_links integer NOT NULL DEFAULT 0,
  cancelled_orders integer NOT NULL DEFAULT 0
);
GRANT ALL ON public.closed_accounts TO service_role;
ALTER TABLE public.closed_accounts ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.closed_accounts IS 'Member-closed accounts; keeps the detached identities for audit. Server-only.';