# SEEDS launch review · Round 4

**Changes requested. Hold the merge and PIN reset notice.** Campaign preparation now rolls back cleanly and the Bitcoin book passed the early-access transition tests. Two email cases remain. A member who replaced a PIN after the list was saved can still receive the reset notice. An operator can also mark a newly resumed delivery as failed while it is sending.

| Reference | Verified revision |
|---|---|
| Implementation | [9a9c39e984852adae46ff871412dc6464c9dc69c](https://github.com/blockchainmint1/seeds/commit/9a9c39e984852adae46ff871412dc6464c9dc69c) on `claude/launch-dec25` |
| Handoff | [687f6fccb17b87f4d11cf4ece2425b160f72dae5](https://github.com/blockchainmint1/seeds/blob/687f6fccb17b87f4d11cf4ece2425b160f72dae5/docs/handoffs/2026-12-26-launch-audit-round-4.md) adds only the handoff |
| Main and merge base | [9a4078ba02bc4d633ecf8261fa904a21a4de8f3f](https://github.com/blockchainmint1/seeds/commit/9a4078ba02bc4d633ecf8261fa904a21a4de8f3f) · [Full comparison](https://github.com/blockchainmint1/seeds/compare/9a4078ba02bc4d633ecf8261fa904a21a4de8f3f...9a9c39e984852adae46ff871412dc6464c9dc69c) |
| Previous implementation | [0b96f7b086e91ba9b33aebea3350c8db64e2f821](https://github.com/blockchainmint1/seeds/commit/0b96f7b086e91ba9b33aebea3350c8db64e2f821) · [Round 4 changes](https://github.com/blockchainmint1/seeds/compare/0b96f7b086e91ba9b33aebea3350c8db64e2f821...9a9c39e984852adae46ff871412dc6464c9dc69c) · [Round 3 report](seeds-0b96f7b.md) |
| Scope | 231 paths against main. The incremental comparison covers 27 implementation paths plus the preceding handoff. No package manifest or Bun lockfile changes this round. Migration 0288 is new. |

This verdict applies to the implementation SHA above. I reviewed the changes, related callers and tests, and the prior findings. This is a targeted re-review following the [application-wide review](seeds-e51ec1b_r2.md). The two reproductions below used the actual application functions with synthetic member records, an in-memory data client and a mock sender. No email left the test process.

## SEEDS-015 · High · Partial · Queued notices can outlive PIN eligibility

The [notice planner](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/approval-pin/team-reset.ts#L39-L57) excludes members with a replacement PIN. The pagination and preview checks passed again. [Campaign preparation](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/email-admin.server.ts#L148-L166) compares the approved recipient list before saving. [Batch delivery](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/email-admin.server.ts#L188-L230) rechecks newsletter subscriptions but does not check whether the member now has a PIN. [Resume in the archive](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/routes/_authenticated/admin.communication.email.tsx#L263-L273) uses that same delivery path.

| Independent case | Observed outcome |
|---|---|
| Prepare a notice for 26 eligible members. One sets a PIN before the first delivery call. | A fresh notice plan counted one replacement. The mock sender received all 26 messages, including that member's. |
| Prepare 41 and send one batch. The last waiting member sets a PIN. Resume the campaign. | The first batch sent 40. The planner counted one replacement, the archive still showed one waiting and resume sent that last notice. |

The [notice](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/approval-pin/team-reset.ts#L113-L124) tells the member their PIN was wiped and asks them to link their wallet again. That instruction can now reach someone who already completed the process. The risk extends to a single small batch.

**Acceptance criteria.** Revalidate the approved, still-unsent members for the specific reset before the first batch and each subsequent or resumed batch. Never expand the approved audience. Record a skip with a clear reason for a replacement PIN. If the check is incomplete, send nothing from that batch and leave a safe way to retry. Account for the campaign's own [queued and sending lines](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/approval-pin/team-reset.ts#L64-L68) when checking prior delivery. In regression tests, expect 25 sent and one skipped in the first case, 40 sent and one skipped in the second, and no further sends on retry. Reconcile preview, archive and sandbox deliveries.

## SEEDS-017 · Medium · Partial · Recovery can misclassify a live send

**Original save failure resolved.** [Migration 0288](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/drizzle/migrations/0288_prepare_email_campaign.sql#L6-L40) and the [campaign writer](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/email-admin.server.ts#L162-L181) save the campaign and recipient rows in one transaction. The [database tests](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/email-campaign-database.test.ts#L37-L78) passed, including a bad row at position 501 of 600 and a transaction rollback. The [501-member retry](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/email-campaign-recovery.test.ts#L63-L76) passed with no stranded rows and one mock delivery per recipient. The [archive reader](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/email-admin.server.ts#L268-L282) pages through recipient rows. The [controls](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/routes/_authenticated/admin.communication.email.tsx#L263-L304) now support continuing or cancelling waiting work.

**Remaining issue.** The handoff acknowledges that the timer uses campaign age. The [display rule](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/email-admin.ts#L88-L92) and [server action](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/email-admin.server.ts#L282-L307) use the campaign creation time because [claiming a batch](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/drizzle/migrations/0244_email_communication_log.sql#L85-L99) records no claim time. This also affects a one-person send started just now from an older queue.

1. I set a synthetic campaign's age to one hour, started its one waiting message and paused the mock sender before completion.
2. The archive immediately counted one interrupted and zero in progress. The manual recovery action changed one row to failed.
3. I released the sender. It reported one success and the mock recorded one delivery. The [completion update](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/email-admin.server.ts#L208-L230) requires a still-sending row, so the archive retained one failure. The notice planner offered the recipient again.

A subsequent retry can send a second copy. The manual warning helps with uncertain provider outcomes, but it cannot reconcile a known success lost this way. I observed one mock delivery and renewed eligibility. No automatic duplicate was observed.

**Acceptance criteria.** Measure the 15-minute interval from the current claim for each message or batch. Both the archive and server must protect recent or active work, including when an older interrupted line shares its campaign. Test a fresh campaign and a one-hour-old resumed campaign at claim time, 14 minutes and the 15-minute boundary. Recover only genuinely stale work. A concurrent success must remain sent, counted once and excluded from retries. Keep an explicit operator decision for truly unknown delivery outcomes.

## SEEDS-018 · Medium · Closed · Bitcoin early-access book

The [eligible owner and order filters](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/btc/early-book.server.ts#L18-L37) now apply to [matching before the 25-order limit](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/order-book.server.ts#L18-L34), [order approval](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/order-approval/order-approval.server.ts#L48-L50), [trading](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/trading.server.ts#L75-L79) and [displayed depth](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/market.server.ts#L60-L70). [Paths guidance](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/paths/registry.ts#L180-L186) describes resting orders while access is restricted.

The [transition tests](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/btc/early-book.test.ts#L32-L111) passed. A resting public order stopped appearing and competing with a tester's order in early access, then returned on reopening. Better-priced ineligible orders did not crowd out eligible ones. Removing a tester, an empty group, pagination and failure to read the group were covered. The [payment checks](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/btc/early-book.test.ts#L134-L144) also passed for no payment and a recorded first payment. Some checks inspect source wiring. Verify the screen and actual transaction sequence in staging.

## Prior findings

**12 closed, five partial and one open** across SEEDS-001 through SEEDS-018. The two email findings above are the reasons to hold this merge.

| ID | Status | Evidence and remaining work |
|---|---|---|
| SEEDS-001 | Partial | [Deposit watcher](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/alerts.server.ts#L350) unchanged. Demonstrate both alert paths below, at and above ten cents, including repeat observations, in staging. |
| SEEDS-003 | Open · High for lending | [Lending remains disabled](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/loans/rules.ts#L16). Keep it closed until price age, source and observation requirements are agreed and stale-data and outage tests pass. |
| SEEDS-013 | Partial · Low | The new [test lint error](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/lib/approval-pin/team-reset-readers.test.ts#L130) is gone. Document the remaining formatting baseline and track existing diagnostics separately. |
| SEEDS-016 | Partial | [Open-tab refresh](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/src/routes/__root.tsx#L175-L200) still needs signed-in evidence of switching in both directions, returning to the tab and recovering from a failed refresh. |
| SEEDS-004, 005, 007, 009, 014 | Closed · Retained | Market reader tests passed. Admin totals, TSD and P2P mirror database suites passed in both orders. |
| SEEDS-002, 006, 008, 010–012 | Closed · Retained | [Prior review](seeds-0b96f7b.md) and [round 2](seeds-511011d.md) cover AI controls, price display, billing, clipboard, home label and README. No contrary evidence in this change. |

## Verification and limits

The developer reports 3,052 passing and 234 skipped across 327 files on Bun 1.4.4. I ran the following independent checks on an archive of the reviewed commit. I did not rerun the entire default suite or the separate full-project database checks.

| Check | Independent result |
|---|---|
| Frozen dependencies with installation scripts disabled, Bun 1.5.0 | TypeScript no-emit and production build both passed. |
| Eight targeted test files | 86 passed, zero failed with a 150-second timeout. Five large campaign cases exceeded the default five seconds on the first run under concurrent load. The same selection passed on rerun. |
| PostgreSQL 18.7, [database runner](https://github.com/blockchainmint1/seeds/blob/9a9c39e984852adae46ff871412dc6464c9dc69c/scripts/run-database-suites.sh) | 16 suites on fresh databases in normal and reverse order. 191 cases per order with no skips or failures, including eight campaign cases. These are the same cases run twice. |
| Non-formatting lint | Across 214 changed TypeScript paths, 183 existed on main and 212 here. Both sides had 16 errors and 20 warnings. No new file, rule and message combination. |
| Migrations | Journal sequence verified through 0288. Migrations 0284–0287 are unchanged since round 3. The isolated campaign suite exercises the relevant original tables and 0288. The deployment runner remains unverified. |

No signed-in browser, external mail, live reset, production data, deployed switch change or funded trade was used.

## Release order and outstanding checks

1. Fix SEEDS-015 and SEEDS-017. Submit a new implementation SHA with regression results and responses by ID for re-review.
2. Confirm the owner's decisions on removing swap and withdrawal dollar limits at deployment, Terms section 2.4 and its date, and whether to retain the unmeasured “much faster” claim. Verify the target PIN configuration before any reset.
3. Inspect the target migration ledger, especially the earlier in-place revision of 0284. Rehearse 0284–0288 with the actual migration runner. **Apply and verify 0288 before starting this application version.** Every campaign depends on the new preparation function.
4. In staging, exercise the signed-in archive controls and PIN panel with a mail sandbox, including interrupted delivery and reconciliation. Verify deposit alerts and open-tab refresh. Test BTC/TSD and P2P USDC with controlled accounts, eligibility transitions and work already in progress. Verify the separate bridge pause and recovery. Keep lending closed.
5. Reserve production release, PIN reset and live communication for separate owner decisions after re-review and staging. If authorized, verify the reset batch and its current preview before sending and reconcile the archive afterward.

[Audit index](README.md) · [Round 3](seeds-0b96f7b.md) · [Round 2](seeds-511011d.md) · [Round 1](seeds-8623ff6.md)
