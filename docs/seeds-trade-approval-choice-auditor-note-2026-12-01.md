# Auditor note — trade approval choice (Seeds PIN / Telegram tap / both), Dec 1 2026

Scope: preview, beta testers only. Needs independent review before anyone else gets it.

## What changed
- Members choose how trades and swaps are approved: `pin`, `telegram` or `both` (`profiles.trade_approval_method`, default `telegram`). Email + 2FA stay required for withdrawals, and withdrawals always keep their Telegram tap (plus PIN when `both`).
- `effectiveMethod` (src/lib/approval-pin/rules.ts, tested) falls back to Telegram unless the member is a beta tester (admin/beta role) AND has a PIN. `PIN_EXECUTION_ENABLED` is now true, but gated by that check.
- `requestSendApproval` stores `needs_pin`/`needs_tap` on each `send_approvals` row. PIN-only rows send no Telegram message. `send_approvals_guard` (migration 0138) makes both flags immutable, records `pin_verified_at`/`tap_verified_at` once while pending, and refuses pending→approved while a required PIN (or, for `both`, the tap) is missing.
- PIN entry is only in `PinApprovalPrompt` → `decideMyPinRequest` (Supabase-auth server fn) → `decideWithPin`: owner-only, pending + unexpired, then `checkPin`. Approval goes through the same `finishApproval` (approveBlocker re-check, order lifetime, continueAfter) as the Telegram tap. Declining needs no PIN.
- Tries: `begin_pin_attempt` row-locks and counts the try BEFORE the hash compare. The 5th wrong try sets a 1-hour lock, `finish_pin_attempt` resets on success, and `set_approval_pin` clears the lock. Lockouts are logged in `approval_pin_events` ('locked'). Constant-time hash compare.
- Setting or changing a PIN needs the existing approval_pin step-up AND an active wallet link created within 15 minutes (`pinLinkFresh`). A forgotten PIN means linking again. Changing the method needs the same step-up, and is logged ('method_changed').
- Each PIN change, method change and lockout emails AND Telegram-messages the owner, whatever their alert settings.
- Send gates that required `telegram_verified` (pocketSender, swap_out, DEX, two-step, relay, hype-chain, wrapped-route) now also accept `canApproveSends` for PIN-only members. AI one-tap buys and withdrawals are unchanged.

## Questions for review
1. Is a 6-digit PIN + 5/hour lock acceptable as the only trade approval for `pin` members (session + PIN)?
2. Are the 15-minute post-link window and the step-up enough to stop someone holding an unlocked phone with email + Telegram from setting a PIN?
3. Is PIN entry inside the signed-in session (no out-of-band channel) acceptable for order/trade/swap purposes?

## Files
drizzle/migrations/0138_trade_approval_method.sql; src/lib/approval-pin/{rules.ts,method.server.ts,pin.server.ts,pin.functions.ts,method.test.ts,enrollment.test.ts,rules.test.ts,AGENTS.md}; src/lib/pocket-send/approvals.server.ts and pocket.server.ts; gate edits in xchain/send.server.ts, dex/swap.server.ts, two-step, relay, hype-chain, wrapped-route; UI: components/account/{TradeApprovalCard,ApprovalPinCard}.tsx, components/site/PinApprovalPrompt.tsx, routes/__root.tsx, account.security.tsx, welcome.tsx.

Tests: approval-pin, pocket-send and order-approval suites passed (65 pass, 1 privileged skip); typecheck clean.
