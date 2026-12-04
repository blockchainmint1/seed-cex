# Seeds PV1 / OA1 audit fixes

December 4, 2026. Base: `24ae0a8`. Delivery copy records the latest commit.

## Approved scope

Bobby approved both findings from the review of `d8fdf3c`: remove identifying member notes from current source (PV1), and end standing approvals issued before a wallet re-link when the member later disconnects that wallet (OA1). No hold-age or open-order restrictions were added to authorized trade recovery.

## Changes

- `src/lib/order-approval/rules.test.ts` and its folder `AGENTS.md`: removed the real member's identifying incident notes. Regression fixtures remain synthetic. Existing published history was not rewritten; PV1 is removed at the current revision, not erased from older commits.
- `src/lib/pocket-send/approvals.server.ts`: `cancelApprovals` accepts an additional `userId` filter, ANDed with any existing filters. Its existing `pending` / `approved` status restriction remains. User-scoped cancellation also sends the existing consolidated order-removal notice. Existing link/ref/purpose callers retain their behavior.
- `src/lib/hme-link-revoke.server.ts`: after the owner-scoped active-link update returns at least one revoked link, cancel live approvals by owner, covering approvals attached to replaced link rows. Cancellation runs once, not once per link, then the existing AI pause and email follow-up run. The now-redundant per-active-link cancellation was removed.
- Existing `continueOrderRequest` is reused without changes: ended approvals cancel resting `open` / `partial` orders with `cancel_reason = approval_ended`. Pending requests end without placing an order. Working requests retain their existing lease/recheck behavior.
- If an optional link ID is stale or belongs to another member, the active-link update returns no rows and no approvals, orders, AI plans or notices are changed.
- Same-pocket re-linking alone remains valid; different pocket addresses, ended approvals, wrong members, worse prices and cap overruns remain refused by the existing rules. No authorization is reset or extended; no send path or transaction evidence changed. Used approvals remain untouched by this cancellation.

## Verification

Command:

```text
bun test src/lib/hme-link-revoke.test.ts src/lib/order-approval/rules.test.ts src/lib/pocket-send/rules.test.ts src/lib/trade-issues/finish-recovery.test.ts src/lib/telegram-actions.test.ts
```

63 pass, 0 fail. Four new isolated server tests run the real revoke function, real approval cancellation query/loop and real `continueOrderRequest` cleanup against simulated database rows. Database and communication/key-adjacent dependencies are mocked in subprocesses, preventing live effects and cross-test mock contamination.

The new tests verify owner-wide old/current approval cancellation; actual order removal and `approval_ended` reasons; preservation of another member's orders/approvals and already-used approvals; deletion of the active test key; consolidated follow-up; stale-link no-op; current Telegram revoke; and wrong-owner link no-op. Existing tests retain same-pocket re-link authorization and different-address refusal coverage.

Preview build OK; `git diff --check` clean. Source search confirms the identifying incident notes are absent from the current order-approval folder. Existing index/account metadata inspected; no page, UI, route or metadata changes made.

Root `AGENTS.md` is already over its size budget; cancellation guidance was updated in the existing order-approval folder rules instead.

## Limits and retest

No real wallet was disconnected, member message sent, order changed, coins moved, database migration applied or publication performed. This is not a live signed-in end-to-end verification. Independent review and an authorized disposable-wallet retest remain outstanding.

After audit, use a disposable test member: place/tap a small limit order, re-link the same wallet, confirm the approval still applies, then disconnect from Security. Read back that both the old order approval and resting order are cancelled and the key is removed; verify a single consolidated notice. Repeat with the current verified Telegram revoke. A stale old-link Telegram button must leave the replacement active link and its orders unchanged. No failed-match strike should arise from a resting order left on the book by this revoke.

Existing cancellation/query and order-continuation error behavior is unchanged; this is not a new atomic revocation transaction or a repair/backfill of previously disconnected accounts. Already-claimed/signed payments retain existing settlement safeguards and are not reset.

The uploaded audit cleared `d8fdf3c`, not the newer `78e6c67` (TI2), `24ae0a8` (fee-address popup), or this change; all newer work still requires independent review before publication.