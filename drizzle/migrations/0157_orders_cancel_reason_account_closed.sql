ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_cancel_reason_known;
ALTER TABLE public.orders ADD CONSTRAINT orders_cancel_reason_known
  CHECK (cancel_reason IS NULL OR cancel_reason = ANY (ARRAY['coins_left_pocket'::text, 'reapprove_needed'::text, 'approval_ended'::text, 'link_moved'::text, 'account_closed'::text]));