UPDATE public.monero_wallets
SET wallet_name = 'seeds-' || left(encode(sha256(convert_to('xmr-watch:' || address || ':2', 'UTF8')), 'hex'), 32),
    restore_height = NULL, status = 'pending', tries = 0, error = NULL, updated_at = now()
WHERE wallet_name ~ '^seeds-[0-9a-f]{32}-r2$' AND status <> 'ready';