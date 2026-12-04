CREATE TABLE public.trade_issue_causes (
  trade_id uuid PRIMARY KEY REFERENCES public.trades(id) ON DELETE CASCADE,
  auto_cause text NOT NULL,
  cause text,
  lesson text,
  confirmed_by uuid,
  confirmed_at timestamptz,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.trade_issue_causes TO service_role;
ALTER TABLE public.trade_issue_causes ENABLE ROW LEVEL SECURITY;
CREATE INDEX trade_issue_causes_seen ON public.trade_issue_causes (first_seen_at DESC);