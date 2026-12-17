-- DB1: column-level revokes do nothing while a table-level grant remains.
REVOKE SELECT ON public.escrows FROM anon, authenticated;
GRANT SELECT (id, trade_id, leg, multisig_address, expected_amount, funded_amount, confirmations, funding_txid, release_txid, status, created_at, updated_at, claimed_at, sent_at, sent_network, confirmed_at, sent_from, sent_nonce, rebroadcast_at) ON public.escrows TO authenticated;

REVOKE SELECT ON public.api_keys FROM anon, authenticated;
GRANT SELECT (id, user_id, label, key_id, scopes, ip_allowlist, enabled, last_used_at, created_at) ON public.api_keys TO authenticated;

-- WL1: the browser may read its own wallets row, never write it.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.wallets FROM anon, authenticated;
CREATE POLICY wallets_own_select ON public.wallets FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY wallets_own_all ON public.wallets;