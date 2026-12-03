# close account

- Close account (Account → Security, src/lib/close-account/, rules tested): typed phrase + email code + fresh 2FA, refused while swaps/trades/P2P/loans/withdrawals run; cancels orders, revokes links and wipes every stored key copy, removes API keys/PIN/2FA/Telegram, bans the auth user, and frees hm_member_id/identity/email (old values kept in server-only closed_accounts). Why: members can start over with the same wallet while audit history stays; coins are never touched.
