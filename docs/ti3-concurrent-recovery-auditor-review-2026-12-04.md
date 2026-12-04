# Seeds TI3: concurrent trade recovery

December 4, 2026. Base `6d48a35`; delivery copy records the latest commit.

## Rule and approved scope

**One staff member's attempt to finish a held trade must not interrupt another attempt or cancel the approval it is using.** Bobby approved fixing TI3 while preserving the original order approval lifetime, approved payment terms and preference-respecting restart notice. Settled/paid/refunded/closed member records, member settings, and existing access permissions are not repaired or changed by this work.

The auditor's suggestion to cancel only approvals inserted by the caller would not cover the reverse ordering, where the caller that reused the row wins and the inserter loses. This implementation serializes staff issue actions and atomically fences cleanup against action ownership and live trade state instead.

## Implementation

- Both `askToFinish` and `callOff` claim one durable per-trade action token **before** case reads, preflight, approval closing, derivation or fallback. A competing staff request returns a refresh message without entering any of that work. Ownership is independent of the admin ID, so the same admin's duplicate requests are blocked too.
- The claim lasts ten minutes (an operational safety timeout chosen for this change, not an approval-lifetime limit), and is released by its own token in `finally`. A cut-off request leaves a lease that becomes reclaimable; a stale token cannot release a replacement claim or perform its restart/cleanup. Other trades have independent claims.
- `transition_trade_issue_action` locks the trade and checks token, unexpired lease and disputed status atomically. It permits only `both_funded` with existing settlement start, or `timed_out` with no recorded escrow/approval payment ID. Existing server-side case, frozen-member, payment-confirmation, pocket and fee preflight remain.
- `cancel_trade_issue_approval` locks the trade, requires the current token and `disputed`/`timed_out` status, then cancels only the exact trade-leg row with `pending`/`approved` status and no txid. It cannot cancel a live restarted trade's approval, another trade's approval, a used row or signed evidence. After expiry, a token still owns cleanup only until another claim replaces it; expiry never permits that old token to restart.
- Previous finish requests are closed individually by their saved IDs through this guarded function. The old broad cancellation of all trade-leg rows after finding one finish request was removed. The neutral Telegram edit is sent only when that specific row was closed.
- Team fresh-request fallback passes `replaceExisting: false` to `requestSendApproval`; it will not cancel/replace a conflicting live approval, including if a stale request reaches fallback after a lease overrun. Other callers retain the helper's prior default behavior.
- The related member callback had a separate read/transition race. `resume_trade_finish_request` locks the trade and then the **exact** approval, verifies approved/unexpired `trade_leg`, matching trade and `meta.finish_request = 1`, and transitions once. If the callback wins, staff cleanup sees an active trade and does nothing. If cleanup wins, the callback cannot restart with the closed approval.
- Successful recovery still records `finish_resumed`, sends the same settlement-preference-respecting notice (not payment confirmation), then uses normal `advanceOne` send/claim/evidence checks. No price, cap, destination, member authorization or expiry was extended.

## Database changes and deployment

Additive migrations were applied to the project's shared database:

- `0168_trade_issue_action_guard_ti3.sql`: nullable token/until fields on `trades`, plus server-only claim, release, transition and exact-cancel functions.
- `0169_trade_issue_transition_enum_ti3.sql`: replace the transition function to assign via the existing trade-status type; the first definition used a text input for an enum column. The corrected function was verified by actual rollback-only transitions.
- `0170_trade_finish_callback_guard_ti3.sql`: server-only atomic member-finish callback.

Generated client types/journal/snapshots came from the migration tool. No new table, policy, cron job, browser grant, admin role or member setting was added. All five new functions explicitly revoke PUBLIC/anon/authenticated execution and grant only service_role. Live privilege read-back confirms anon=false, authenticated=false, service_role=true. These functions are reached behind the existing authenticated `requireAdmin` staff actions or the existing verified approval continuation; no new public endpoint was created.

The published application is unchanged and does not use the new guard until code publication. The additive schema is already on the shared database; existing payments were not updated.

## Cross-app check: places that meet this rule

Every entry below was read during this change; “checked” here does not mean a live funded run.

| Place | Code inspected | Result for TI3 |
| --- | --- | --- |
| Team issues buttons / stale tabs / two admins | `routes/_authenticated/admin.issues.tsx`, `lib/admin-issues.functions.ts` | Existing local busy state is only per browser. Existing staff handlers still require authenticated admin unlock; shared protection now lives in the server action, not the UI. |
| Ask to finish using old order approval | `trade-issues/finish.server.ts`, `finish-recovery.ts` | Fixed: claim before work, token-fenced transition and exact cleanup; loser never derives or closes anything. |
| Ask to finish fresh-request fallback | `finish.server.ts`, `pocket-send/approvals.server.ts` | Fixed: same action guard and no replacement of another live approval. |
| Call off | `finish.server.ts` | Fixed: shares staff action guard; guarded transition rechecks recorded payments under the trade lock. Existing post-call-off fill/approval cleanup retained. |
| Telegram / PIN fresh finish continuation | `pocket-send/approvals.server.ts` continuation, `finish.server.ts::resumeFinishRequest` | Fixed: exact approval and disputed trade checked atomically before restarting; no extra member tap introduced. |
| Shared fill approval insertion | `order-approval/order-approval.server.ts::fillApprovalFromOrder` | Existing unique-index recovery deliberately reuses the same live row. Kept unchanged; staff serialization and guarded cleanup handle that shared ownership safely. |
| Order placement / cut-off order recovery | `order-approval/order-approval.server.ts::placeApprovedOrder`, `finishPlacedOrder` | Existing order lease and matched-only settlement selection retained. Does not run staff issue cleanup. |
| Ordinary autosettle and repeated initial starts | `autosettle.server.ts` | Selects only matched trades; keeps existing settlement-start CAS and claimed/signed-evidence protections. Does not run the held-trade staff recovery branch. No TI3 change made here. Existing separately recorded pre-lock cancellation concerns remain outside this approved staff-recovery fix; this is not a clearance of them. |
| Minute job / unstarted retry / confirmation / second send | `routes/api/public/jobs/send-approvals.ts`, `settle/confirm.server.ts` | Existing authenticated schedule, matched/both_funded filters, retry claims and normal send guards retained. Disputed trades are not resumed by this job until staff/member recovery transitions them. |
| Reserved approval voiding | `pocket-send/approvals.server.ts::voidReservedApprovals`, confirmation hold path | Existing used/no-txid/no-error restriction retained; no approved shared row is cancelled by TI3 cleanup in this path. |
| Guard / transition / cancel / callback database functions | Migrations 0168–0170, live schema/privileges | Checked and exercised by rollback assertions; exact-row ownership and state fencing implemented. |

## Verification

- Focused tests: **74 pass, 0 fail** across seven files (staff entry points, generic guard, fallback, existing diagnosis/order approvals/wallet revoke/confirmation rules).
- Full `bun test`: **2,115 pass, six pre-existing skipped, 0 fail**, 200 files. The skipped privileged advertiser tests are not TI3 coverage.
- New server regression deliberately pauses the first real `askToFinish` entry point at its mocked send; second real Ask and Call off requests both lose without derivation, cancellation or another notice/send. Dependencies and records are synthetic in isolated subprocesses.
- Generic concurrency regression verifies one derivation/notice/send, no losing cleanup or release, and release/retry after a failed owner. Fallback regression exercises the real approval helper and proves it never writes a replacement.
- `action-guard.db.test.sql` is kept beside the other tests. Executed against the real database under BEGIN/ROLLBACK using only newly inserted synthetic rows: one owner, loser refusal, wrong-owner cleanup/release refusal, expired takeover, stale-worker fencing, owner cleanup, cross-trade isolation, signed/used approval preservation, safe/unsafe call-off, invalid status refusal, active/settled refusal, callback identity/marker validation, callback-wins cleanup protection and duplicate callback refusal. All assertions passed; no fixture was retained.
- Preview build OK; `git diff --check` clean. Existing index and Team issues leaf metadata inspected; no page/head changes made.
- Root `AGENTS.md` is already beyond its size budget; architecture guidance was updated in the existing trade-issues folder rules instead.

## Ready for retest / not yet verified

No real member trade, order, approval, key, message or coins were changed in testing. No publication performed. Simulated funded state and rollback database checks are **not** a signed-in funded end-to-end run.

After independent review, two unlocked staff sessions should click Ask to finish for the same authorized funded test trade simultaneously: only one begins recovery, the other is told to refresh, the winner's approval stays live, and exactly one payment/notice is recorded. Race Call off against recovery only on a safe never-sent test case. Separately race approval of a fresh finish request against staff cleanup; at most one state change wins, and no cancelled approval restarts a payment. Force derivation failure and a cut-off/expired lease, then verify the next permitted attempt can proceed without resetting any authorization.

Independent audit and the authorized funded unlocked-admin run remain blockers before publication. This change does not repair historical closed records, extend TI1 approval lifetimes, or change the deferred welcome kit.