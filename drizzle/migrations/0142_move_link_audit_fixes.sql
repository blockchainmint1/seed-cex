ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_cancel_reason_known;
ALTER TABLE public.orders ADD CONSTRAINT orders_cancel_reason_known
  CHECK (cancel_reason IS NULL OR cancel_reason = ANY (ARRAY['coins_left_pocket'::text, 'reapprove_needed'::text, 'approval_ended'::text, 'link_moved'::text]));
CREATE UNIQUE INDEX IF NOT EXISTS hme_links_one_active_identity ON public.hme_links (identity_address) WHERE status = 'active' AND identity_address IS NOT NULL;
COMMENT ON INDEX public.hme_links_one_active_identity IS 'Audit ML6: one wallet identity has at most one active link, so the move-link clash check can never miss a second owner.';