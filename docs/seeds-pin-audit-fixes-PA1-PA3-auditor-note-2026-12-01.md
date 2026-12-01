# Seeds — fixes for PIN review PA1–PA3 (follow-up to 1569458)

Migration: drizzle/migrations/0139_pin_holds_and_method_detail.sql

## PA1 (High) — leaving the PIN needs the PIN
- `methodChangeNeedsPin` (rules.ts, tested): once a PIN exists, any method change except to `both` requires the current PIN.
- `saveMethod` runs `checkPin` (same begin/finish attempt lock, counts toward 5/hour) before writing. Step-up still required.
- Forgot PIN: the member must first complete the held PIN reset (PA2), then change method with the new PIN.

## PA2 (Medium) — replacing a PIN
- `savePin` with revision > 0 requires `currentPin` (checked via `checkPin`), or `forgot: true`.
- `forgot` → `hold_pin_reset` stores the new salt/hash in `approval_pin_holds` (server-only, one pending per member), apply_after = now + 24h (DB refuses < 24h), with a SHA-256-hashed 32-byte cancel token.
- Owner gets email + Telegram (regardless of alert settings) with `/pin-reset-cancel?token=…`; that page needs a button press (scanners can't cancel), no-referrer. Signed-in owners can also cancel from the PIN card.
- `apply_due_pin_hold` runs lazily under the per-member advisory lock on every setup read / PIN check; refuses (`stale`) if the PIN revision changed; applying clears the lock counter and logs `changed/held_reset`.
- First enrollment after a fresh link stays immediate. Still open: confirm with HME Wallet that re-linking requires the wallet's own unlock or recovery phrase.

## PA3 (Low) — default to both
- `methodAfterFirstPin`: a first PIN switches `telegram` → `both` when Telegram is ready (→ `pin` otherwise); an explicit earlier choice is kept. Card labels "Both (recommended)" and shows the trade-off on PIN-only. Every method change logs `detail = "from->to"`.

## Unchanged
Withdrawals (email + 2FA + Telegram tap), tester-only `effectiveMethod`, DB approval guard, tries/lock.

Tests: `bun test src/lib/approval-pin` 19 pass, 1 privileged skip.
