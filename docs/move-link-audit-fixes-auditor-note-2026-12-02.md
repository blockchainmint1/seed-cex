# Move-link audit fixes (ML1–ML6, H1) + HME Wallet addendum — auditor note, 2026-12-02

Scope: Seeds side only. Base: 901f52e. HME Wallet addendum (show both accounts) included; 24-hour cancel hold declined by the owner, not built.

- ML1: `oldAccountActivity` counts swaps via `loadOpenSwaps` (tsd_routes, swap_sends, ton_swaps, hype_chains, wrapped, dex, two-step, relay) and `pocket_withdrawals` not in (cancelled, confirmed, failed). `withdrawals` query dropped.
- ML2: every count throws on error/null; `loadOpenSwaps` errors and `lastMoveAt` errors refuse the move (409, nothing changed).
- ML3: cooldown + activity check, challenge burn and `endOldLink` run inside `withPocketSpendLock(oldUser)`.
- ML4: `pauseAiBuying` sets `ai_plans.execute=false` for locked plans on move and on every Seeds-side revoke (`revokeActiveHmeLinks`).
- ML5: moved-away orders get `cancel_reason = 'link_moved'` (constraint extended, migration 0142).
- ML6: partial unique index `hme_links_one_active_identity` (identity_address WHERE status='active'); live check found 0 duplicates first. Clash read error → 503 refusal.
- H1: linked-elsewhere 409 carries `code: "wallet_linked_elsewhere"`; text unchanged.
- Addendum: manifest `account_label` and 409 `linked_account` = `accountLabel()` (masked email `b***@domain`, else `Seeds account xx***`; printable ASCII ≤64; tested). A move's signed message adds `Move-To: <label of the signed-in account>` right after the Move-Link line; Seeds recomputes it server-side, so a signature only verifies for the account the member saw. Label shown only after the wallet's identity signature verified (409) or to the manifest holder (own account).

Tests: move-link rules + message (Move-To ordering) + hme-link + swap suites, 99 pass; typecheck clean. Not run: a real-wallet move (owner's four-case test).
