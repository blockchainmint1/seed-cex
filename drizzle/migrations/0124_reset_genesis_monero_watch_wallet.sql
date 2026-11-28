UPDATE public.monero_wallets
SET wallet_name = wallet_name || '-r2', restore_height = NULL, status = 'pending', tries = 0, error = NULL,
    balance_units = NULL, unlocked_units = NULL, scanned_height = NULL, scanned_at = NULL, updated_at = now()
WHERE restore_height = 0 AND status = 'ready' AND wallet_name NOT LIKE '%-r2';