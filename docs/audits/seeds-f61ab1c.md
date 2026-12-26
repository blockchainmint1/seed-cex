# SEEDS launch review · Round 6

**Changes requested. Hold the merge and live PIN notice.** SEEDS-019 and SEEDS-021 are closed. SEEDS-020 is partial. The original one-write failure now recovers correctly. The remaining problem is how an operator reconciles a sustained outage. A bulk action changed two messages when the screen offered to change one. A later receipt confirmation reported success while the original message remained failed and its replacement was still queued.

| Reference | Verified revision |
|---|---|
| Reviewed implementation | [f61ab1c414893570dce2209f72dd60923a40a75d](https://github.com/blockchainmint1/seeds/commit/f61ab1c414893570dce2209f72dd60923a40a75d) on `claude/launch-dec25` |
| Handoff | [4a314e4e9012e7642510669fd0135c48db5fb704](https://github.com/blockchainmint1/seeds/blob/4a314e4e9012e7642510669fd0135c48db5fb704/docs/handoffs/2026-12-26-launch-audit-round-6.md) is the direct child and adds only the handoff |
| Main and merge base | [9a4078ba02bc4d633ecf8261fa904a21a4de8f3f](https://github.com/blockchainmint1/seeds/commit/9a4078ba02bc4d633ecf8261fa904a21a4de8f3f) · [Full comparison](https://github.com/blockchainmint1/seeds/compare/9a4078ba02bc4d633ecf8261fa904a21a4de8f3f...f61ab1c414893570dce2209f72dd60923a40a75d) |
| Previous implementation | [5c31965a781e4a0a4e7d577c699174f3757deaca](https://github.com/blockchainmint1/seeds/commit/5c31965a781e4a0a4e7d577c699174f3757deaca) · [Incremental comparison](https://github.com/blockchainmint1/seeds/compare/5c31965a781e4a0a4e7d577c699174f3757deaca...f61ab1c414893570dce2209f72dd60923a40a75d) · [Round 5](seeds-5c31965.md) |
| Scope | 243 changed paths against main. The round 6 comparison contains 24 changed implementation, test and documentation paths plus the round 5 handoff. No package manifest or Bun lockfile changes. Migration 0290 is new. |

This verdict applies only to the implementation above. I reviewed the changes, related callers, database operations, tests and prior findings. This is a focused follow-up to the [application-wide review](seeds-e51ec1b_r2.md). All mail experiments used synthetic recipients and a mock sender. An acceptance means the mock provider accepted a message. No real email was sent.

## SEEDS-020 · Medium · Partial · Recovery after a sustained archive outage

**Verified improvement.** [Delivery](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/lib/email-admin.server.ts#L263-L282) now stops after the current group of eight when a result cannot be stored. [The retry loop](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/lib/email-admin.server.ts#L295-L309) rechecks the saved row and repeats the write without sending again. I independently failed the first sent-status write. The result was one acceptance, one archived success, zero unconfirmed and zero eligible for another notice. The [lost-response, fallback and receipt tests](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/lib/email-result-saved.test.ts#L15-L100) also passed.

### The bulk action can change more rows than the operator saw

The [archive button](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/routes/_authenticated/admin.communication.email.tsx#L347-L353) shows the number of interrupted rows at the last read. [The handler](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/routes/_authenticated/admin.communication.email.tsx#L313-L317) sends only the campaign and action. [The server](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/lib/email-admin.server.ts#L421-L429) calls [the database function](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/drizzle/migrations/0289_email_claim_time.sql#L39-L54), which selects every sending row old enough at execution. It has no way to tell which rows the operator reviewed.

I exercised the database function on scratch PostgreSQL with two claims aged 16 minutes and 14 minutes 58 seconds. One met the cutoff. After 2.2 seconds, the same campaign action changed **both**. Both individually met the database age requirement by then. The defect is the expansion of the selection.

I repeated the sequence through the application functions using the in-memory provider. The second message had a mock acceptance whose archive write failed. The detail view returned one interrupted and one in progress. After the second crossed 15 minutes, the bulk action changed two rows and both members became eligible. An explicit new campaign produced three total acceptances for two recipients. The duplicate required manual recovery and a subsequent send. Merely waiting did not cause another delivery.

### A late receipt can report a success the archive does not contain

If a replacement is queued before the old receipt is recorded, the [unique index](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/drizzle/migrations/0290_email_notice_owner.sql#L23-L24) prevents restoring the failed original to sent. [The conflict branch](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/lib/email-admin.server.ts#L305-L316) attempts to write a note, ignores that write's result and returns true. [Confirmation](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/lib/email-admin.server.ts#L336-L348) counts the row as recorded and [the page](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/routes/_authenticated/admin.communication.email.tsx#L305-L312) drops its receipt.

I reproduced the database constraint error with the real schema and passed that error through the data-client test double at the failed restoration. This combined a PostgreSQL check with an application simulation. It was not an end-to-end hosted database test.

| After recording the old acceptance | Observed |
|---|---:|
| Reported recorded | 1 |
| Receipts still unresolved in the response | 0 |
| Original campaign sent / failed | 0 / 1 |
| Replacement still waiting | 1 |
| Mock acceptances after sending the replacement | 2 for one member |

The operator can be told the issue is resolved while the second delivery is still possible.

### After the tab is closed, the archive lacks the reference needed for recovery

[Receipts live in tab storage](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/routes/_authenticated/admin.communication.email.tsx#L229-L248). [The log entry](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/lib/email-admin.server.ts#L266-L269) identifies accepted messages by campaign, line ID and provider reference. The [table](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/routes/_authenticated/admin.communication.email.tsx#L252-L273) uses the line ID as a React key and callback argument. Neither identifier needed to match a log entry is visible. The [page-closed test](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/lib/email-result-saved.test.ts#L102-L115) retains the accepted IDs from the original response.

I simulated 10 claimed messages, eight accepted, and an outage that also prevented returning the other two to waiting. I varied claim order relative to the archive's alphabetical order and rendered the actual message table to static HTML with synthetic data. After 16 minutes it showed 10 cut-off rows and 10 record buttons. **Zero of the eight logged line IDs appeared in the markup.** The accepted rows occupied positions 3–10. With the IDs supplied directly to the recovery function, I could record the eight, retry the remaining two and finish with 10 unique acceptances. The operator needs an equally reliable way to select those rows.

The [campaign summary](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/routes/_authenticated/admin.communication.email.tsx#L81-L90) also includes all sending rows under “Didn't send”. [The statistics function](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/drizzle/migrations/0245_email_campaign_stats.sql#L6-L10) counted two freshly claimed rows as interrupted in my PostgreSQL check, with zero recorded failures. This label can mislead an operator deciding whether to retry.

### Acceptance criteria for closing SEEDS-020

1. Bind the action to the reviewed rows and their current claims, or refuse it and refresh when the selection changes. Reproduce the two-row cutoff case. The operator's one-row decision must change at most that row. Also test a changed selection with the same count.
2. Confirm a known acceptance against a queued replacement. Either reconcile both records without another delivery, or preserve an explicit unresolved conflict and prevent the pending duplicate. Check every write. A note on a failed row cannot count as a saved success. A retry must give the same final result.
3. With the original tab closed, use an admin-visible matching reference or an equivalent lookup to identify the eight accepted rows among 10 in a different order. Keep recipient addresses and receipt contents out of logs. Demonstrate 10 unique acceptances, accurate archive counts and no duplicate in a mail sandbox.
4. Show confirmed failures separately from in-progress or uncertain deliveries. Preserve the explicit operator decision for genuinely unknown outcomes and verify both the summary and details in a signed-in session.

## SEEDS-019 · Medium · Closed · Overlapping PIN campaigns

[Migration 0290](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/drizzle/migrations/0290_email_notice_owner.sql#L10-L63) gives each member one live row for a specific notice. The database rejects overlapping preparation in its transaction. [Campaign creation](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/lib/email-admin.server.ts#L163-L174) reports the overlap. [The batch reader](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/lib/approval-pin/team-reset.server.ts#L140-L158) orders older campaigns so legacy duplicates cannot mutually skip each other in the tested cases.

I repeated two simultaneous starts and concurrent delivery calls on the winning campaign using the actual application functions and the in-memory provider. The [two-connection database tests](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/lib/email-campaign-database.test.ts#L187-L223) independently verified that the database keeps one preparation.

| Eligible | Saved | Refused | Unique mock acceptances | Still eligible |
|---:|---:|---:|---:|---:|
| 1 | 1 | 1 | 1 | 0 |
| 26 | 1 | 1 | 26 | 0 |
| 41 | 1 | 1 | 41 | 0 |

[Partial overlap, cancellation, genuine failure, PIN replacement and legacy cases](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/lib/approval-pin/notice-one-owner.test.ts#L16-L132) passed. The remaining recovery issue concerns a row deliberately changed to failed, which releases ownership for a subsequent campaign.

## SEEDS-021 · Low · Closed · P2P test timing

[The new helper](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/lib/p2p-release-database.test.ts#L24-L49) observes competing operations as they start. [The three tests](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/lib/p2p-release-database.test.ts#L295-L365) retain specific rejection assertions and the emergency-ruling test now waits for the competing lock. The suite passed in both runner orders and in 15 additional fresh databases with other checks running. I did not repeat the developer's 90-run stress exercise. No P2P payment logic changed. The developer flagged similar test patterns in three other suites. Those suites passed both orders here.

## Earlier findings and independent verification

**17 closed, three partial and one open across 21 findings.** SEEDS-020 is the reason for this merge hold.

| ID | Status | Evidence or remaining condition |
|---|---|---|
| SEEDS-001 | Partial · Medium | [Deposit watcher](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/lib/alerts.server.ts#L350) unchanged. Stage both delivery paths below, at and above ten cents, including repeated observations without duplicate alerts. |
| SEEDS-003 | Open · High for lending | [Lending stays disabled](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/lib/loans/rules.ts#L16). Resolve price freshness, observation and source requirements and test stale data and outages before enabling it. |
| SEEDS-016 | Partial · Medium | [Page refresh](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/routes/__root.tsx#L175-L200) still needs signed-in evidence for an open tab, switching both ways, returning to the page and recovering after refresh failure. |
| SEEDS-013, 015, 017 | Closed · Retained | Changed-file lint matched the baseline. PIN exclusions and per-claim timing passed again. The [notice](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/src/lib/approval-pin/team-reset.ts#L139-L151) now tells members who already set a replacement that they are done. |
| SEEDS-002, 004–012, 014, 018 | Closed · Retained | [Round 5](seeds-5c31965.md) and [round 4](seeds-9a9c39e.md) cover these fixes. No relevant reversals in this diff. The TSD, mirror, billing and totals database cases passed again. |

The handoff reports 3,096 passing and 253 skipped in the default suite, and two runs in each database order on PostgreSQL 16.15. I independently ran the checks below against the reviewed SHA. I did not run the complete default suite or the separate full-project database cases.

| Check | Independent result |
|---|---|
| Frozen dependencies with install scripts disabled, Bun 1.5.0 | TypeScript no-emit and production build passed. |
| Seven targeted files | 97 passed, zero failures. Included notice ownership, saved outcomes, recovery, PIN planning and batch checks, and coin confirmation. |
| PostgreSQL 18.7, [database runner](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/scripts/run-database-suites.sh) | All 16 suites passed once in each order, 210 cases per order, zero skips and failures. This includes 27 campaign cases. The reverse run repeats the same cases. |
| [Changed TypeScript lint](https://github.com/blockchainmint1/seeds/blob/f61ab1c414893570dce2209f72dd60923a40a75d/scripts/lint-baseline.sh) | 184 files on main and 218 here. Each side had 16 non-formatting errors and 20 warnings. No new file, rule and message combination. Whole-tree counts are developer-reported this round. |
| Schema | 291 ordered journal entries through 0290. Earlier migrations 0284–0289 are unchanged since round 5. Scratch checks used relevant 0244 definitions, campaign statistics and 0288–0290. |

The isolated table render did not exercise a signed-in browser. No mail sandbox, deployment runner, production records, switches, PIN resets, actual mail or funded transfers were used.

## Release order

1. Resolve SEEDS-020 and submit a new implementation SHA with evidence for the four acceptance criteria. Re-review before merge and live mail.
2. Obtain the owner's decision on removing swap and withdrawal dollar limits at deployment, Terms section 2.4 and its date, and the unmeasured “much faster” claim. Verify the PIN and email settings, including receipt support, before any reset.
3. Check the target migration ledger, especially the earlier in-place edit of 0284. Rehearse 0284–0290 through the actual runner. Inspect pre-existing notice rows and outstanding sends before backfill. **Apply and verify 0288, 0289 and 0290 before starting this version.** Verify previous-version compatibility on staging. The handoff's assumption that no earlier production PIN notices exist remains unverified.
4. Rehearse the signed-in archive, lost-tab recovery, PIN panel and preview with a mail sandbox. Verify deposit alerts and open-page refresh. Test BTC/TSD and P2P USDC with controlled accounts across eligibility changes and pending work. Keep lending closed.
5. Deployment, reset and live mail remain separate owner decisions. If authorized, verify the exact reset batch, current preview and archive reconciliation.

[Audit index](README.md) · [Round 5](seeds-5c31965.md) · [Round 4](seeds-9a9c39e.md) · [Round 3](seeds-0b96f7b.md) · [Round 2](seeds-511011d.md) · [Round 1](seeds-8623ff6.md)
