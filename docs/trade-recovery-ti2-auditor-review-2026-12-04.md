# Seeds: TI2 cleanup and restart notices

Date: December 4, 2026. Base: `d8fdf3c`. Latest implementation commit: supplied in the delivered copy of this note.

## Owner-approved scope

Bobby approved cleanup and restart notices, keeping existing approved terms. No hold-age cutoff or open/partial-order restriction was added. Applying the auditor's suggested order-status restriction would exclude fully matched orders and market orders; an old, still-live approval remains subject to all existing member, pocket, coin, side, price, expiry and cumulative-cap checks.

The uploaded audit cleared `c20fffd`, not base `d8fdf3c`. Please also review intervening `00bacb4` (held-payment confirmation recording) and `d8fdf3c` (same-pocket relink authorization) if not already reviewed independently. This note does not claim clearance for them.

## Changes

- `src/lib/trade-issues/finish.server.ts`: retain closing existing finish requests before derivation so they do not consume the order cap. Use a neutral closure message rather than claiming the original order approval already finished the trade.
- If the guarded disputed-to-both_funded transition returns no row or errors, cancel the exact derived approval returned by `fillApprovalFromOrder`. Restrict the update to the same ID, trade ref and trade_leg purpose, pending/approved status and null txid. Never reset an ended approval, cancel a used send, alter evidence or touch the original order approval. Cleanup errors are reported rather than silently ignored.
- After a successful transition and the existing finish_resumed event, send the owing member a Telegram restart notice through existing `notifyUser` and `notify_settlement` preferences. It identifies the trade, owed amount/coin, original authorization and Activity link, and explicitly does not claim payment confirmation. Only the winning restart sends the notice. Unconfigured Telegram, unverified/unlinked chats or disabled settlement alerts receive no notice under existing preferences.
- Notice delivery is awaited, not detached; delivery failure does not stop the already-authorized settlement. The existing watcher/send guards and `advanceOne` remain unchanged.
- `finish-recovery.ts`: small dependency-injected orchestration used by the production recovery function, allowing tests without keys, network calls or real money.
- Folder guidance updated; root AGENTS.md is over its size budget, so no new root rule was added.

## Verification

`bun test src/lib/trade-issues src/lib/order-approval/rules.test.ts src/lib/pocket-send/rules.test.ts src/lib/settle/confirm-rules.test.ts`: **87 pass, 0 fail**, five files.

Five new cases exercise competing call-off cleanup, failed transition cleanup, original-approval fallback with no notice/send, close-before-derive and successful record/notice/send ordering, and notice failure not blocking payment. The intentional test-delivery error is expected output, not a production delivery failure.

Preview telemetry: build OK. `git diff --check` clean. Existing index and Team issues/Lessons route metadata inspected; no page or route changes in this task.

## Limits and retest

Tests exercise the production-used orchestration with substituted operations, not live database updates or real Telegram delivery. No funded recovery, member messages, wallet unlocks or live admin clicks were performed. A genuine end-to-end recovery still requires an unlocked admin and a controlled funded trade; do not treat the helper tests as that verification.

Ready for controlled retest after independent review: race a call-off against recovery and confirm only the unused derived row closes; force original derivation failure and check neutral old-message closure and fresh-request fallback; successfully restart with a live original approval and confirm Telegram restart notice plus eventual on-chain payment and UI confirmation.

No schema, permissions, migration, price, age limit, order-status rule, broadcast/claim logic or retry classification changed. This task does not address broader recovery concurrency or transactionality. No publication performed; independent review required before publishing.