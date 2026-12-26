# Developer handoff · launch branch, sixth audit round

| | |
|---|---|
| Implementation commit | `f61ab1c414893570dce2209f72dd60923a40a75d` |
| Branch | `claude/launch-dec25` |
| Base | `main` at `9a4078ba02bc4d633ecf8261fa904a21a4de8f3f` (unchanged) |
| Previous implementation | `5c31965a781e4a0a4e7d577c699174f3757deaca` |
| Responds to | `docs/audits/seeds-5c31965.md` on `auditor/reports` |
| Size | 243 files changed against the base; 24 implementation files changed since the previous implementation |
| Migrations | One new: `0290_email_notice_owner.sql`. 0284–0289 are unchanged. |
| Release decision | The owner's. Nothing here is on `main` or deployed. No PIN was reset, no email sent, no switch changed. |

## Responses by finding

| Finding | Status | What changed | Evidence |
|---|---|---|---|
| SEEDS-019 | Fixed in code. Not rehearsed in a mail sandbox. | The database allows one live line per member per notice across all sends. An overlapping send is refused when it is saved. | `approval-pin/notice-one-owner.test.ts` (new, 16 tests) and `email-campaign-database.test.ts` (9 new cases on PostgreSQL, two connections). |
| SEEDS-020 | Fixed in code. Not tried on screen. | A send is counted only after its result is saved. Writes are retried and reconciled. An unsaved acceptance is reported and can be recorded. | `email-result-saved.test.ts` (new, 11 tests) and 2 new PostgreSQL cases. |
| SEEDS-021 | Cause found and fixed in the P2P release suite. Not reproduced by chance here. | Competing calls are observed from launch. | See the section below. |
| Auditor's wording suggestion | Done | The notice tells a member who already set a new PIN that nothing more is needed. | `team-reset.test.ts`. |
| SEEDS-001, 003, 016 | Unchanged | Staging checks and lending. | Not done here. |

## SEEDS-019 in detail

**The cause.** Uniqueness and claiming were per send. Two sends could each save the same members. My round-5 check then let each send see the other's `sending` lines and skip its own. I had judged that safe because nobody got two copies; it also meant nobody got one.

**The fix, in the database.** Migration 0290:

| Part | Change |
|---|---|
| `email_messages.notice_key` | The notice a line belongs to. Null for emails that are not account notices. |
| `email_messages_one_live_notice` | Unique on `(notice_key, user_id)` for lines that are `queued`, `sending` or `sent`. |
| `prepare_email_campaign` | Stamps every line of a `pin_reset:` send. Refuses a notice line with no member. |
| Lines saved earlier | The earliest live line of each member keeps the notice; later live duplicates are left unstamped so the index can be built. |

A second send that overlaps a live one fails its single transaction, so nothing of it exists. `createCampaign` reports: "Another send of this notice already covers some of these members. Nothing was saved and nothing was sent." A line that failed or was cancelled is not live, so that member can go in a new send.

**The fix, in the batch check.** For lines saved before the rule, `pinNoticeSkips` now gives sends one order (start time, then id). A line yields to another send's `sent` line, or to any live line of an earlier send. Only the later send gives way, whatever the timing.

**The auditor's cases on the new code:**

| Eligible | How | Mock acceptances | Skipped | Still eligible |
|---:|---|---:|---:|---:|
| 1, 26, 41 | Two simultaneous starts, then two simultaneous deliveries | 1, 26, 41 | 0 | 0 |
| 1, 26, 41 | Two sends already holding the same members, both first batches at once | 1, 26, 41 | 1, 26, 41 (all in the later send) | 0 |
| 26 | The same two sends, delivered one after the other, in either order | 26 | 26 (later send) | 0 |

In the first row both starts pass the app's checks and reach the save; the database lets one through. On PostgreSQL, two connections saving the same 1, 26 and 41 members at once: exactly one succeeds each time.

**Also covered:** partial overlap (a send repeating 10 of its 26 is refused whole, the next preview offers the other 16, all 26 get one); cancellation frees the members; a retry after a real mail-service refusal; a new PIN set before delivery is still skipped. With the rule removed, 13 of the 16 tests fail.

## SEEDS-020 in detail

**The cause.** The completion write's error was ignored, the fallback write was unchecked, and the sent count was raised before either.

**The fix.**

| Step | Behaviour |
|---|---|
| Saving a result | `recordOutcome` writes, and counts the line only if a row changed. Four attempts over about two seconds. The email is not sent again. |
| A write with no answer, or that changed nothing | The stored line is read first. Already saved: done. Still `sending`: write again. Marked "not sent" in flight: put the success back, and check that write too. |
| Still not saved | The step stops before the next group of eight. The line is returned as `unconfirmed` with a receipt signed by the server, never counted as sent. The log records the line id and the mail service's reference. |
| The line meanwhile | Stays `sending`. That member is in no preview and no new send. |
| Reconcile, with the page open | A red box names the count and offers "Record as sent". The server verifies each receipt for that line and send. |
| Reconcile, page gone | Each cut-off line in the archive has "Record as sent" (new function `record_stale_email_sent`, 15-minute rule, database clock). The bulk "mark as not sent" stays, and its text says to record known deliveries first. |

**The auditor's reproduction on the new code:** one recipient, the first write of `sent` returns an error.

| Observation | Before | Now |
|---|---|---|
| Step result | 1 sent, row still in progress | 1 sent, row `sent` with the reference |
| After 16 minutes | Cut off, markable as not sent | Nothing to mark |
| New send | Possible, second acceptance | Refused, nobody eligible |
| Mock acceptances | 2 | 1 |

**Cases tested:** a single write failure; an applied write with a lost answer (one write, not repeated blindly); the fallback failing once; a refusal whose result fails to save once; a sustained outage of writes; an outage of reads and writes. In the sustained outage of 10: 8 accepted and reported as unconfirmed, 0 reported as sent, the step stopped, nobody eligible, marking refused. After the outage the 8 are recorded with their receipts, the 2 never tried are marked and sent once: ten people, ten acceptances. With the write result ignored as before, 8 of the 11 tests fail.

The operator choice for a truly unknown outcome is unchanged.

## SEEDS-021 in detail

**Could not reproduce by chance.** 90 runs of the unchanged suite on fresh databases passed here, 60 of them with 16 busy loops on 4 cores (Bun 1.4.4, PostgreSQL 16.15).

**Reproduced by construction.** The report's hypothesis is right. A competing call answers on its own connection. If its refusal arrives before `expect(...).rejects` is attached, the test fails with the error it expects. Attaching the assertion 50 ms later in the unchanged cancellation test fails every time with "This trade is closed", the symptom in the report.

**The fix.** A `watch` helper records how a competing call ends from the moment it is launched. The three race tests assert on that record, with the same patterns, and a mismatch prints the database's message. With the same 50 ms delay added to all three, the suite passes. The emergency-ruling test also now waits, through the free connection, until the ruling is blocked on the trade lock before the ordinary send commits; before, it committed without waiting.

**After the fix:** 90 further runs pass (60 under the same load). The 16-suite runner passed twice in each order.

**Not done.** `tsd-database-races`, `p2p-mirror-database` and `signed-inputs-database` use the older pattern at about 20 places. They did not fail in the auditor's runs or mine. I left them unchanged to keep this diff reviewable and noted the rule in `src/lib/AGENTS.md`.

## Limits that remain

- Up to eight emails are in flight together, so an outage can leave up to eight accepted but unrecorded.
- The receipts live in the browser tab. If the tab is closed, the durable trace is the server log line and the per-line action in the archive.
- "Record as sent" in the archive is the admin's assertion. It is limited to lines cut off for 15 minutes and is logged.
- The one-owner rule covers `pin_reset:` notices. A future once-per-member notice must be added to `prepare_email_campaign`.
- The limits in the earlier handoffs still apply.

## Test results

| Check | Result |
|---|---|
| `bunx tsc --noEmit -p tsconfig.json` | exit 0 |
| `bunx vite build --mode development` | exit 0 |
| `bun test` (Bun 1.4.4) | 3,349 in 330 files: 3,096 passed, 253 skipped, 0 failed |
| `scripts/run-database-suites.sh`, twice | 16 suites, 210 cases, all passed both times |
| `scripts/run-database-suites.sh reverse`, twice | 16 suites, 210 cases, all passed both times |
| P2P release suite, 90 runs on fresh databases after the fix | 90 passed |
| `scripts/lint-baseline.sh compare origin/main` | 16 errors and 20 warnings on both sides, nothing new |
| `scripts/lint-baseline.sh` | 169 errors and 52 warnings outside formatting, as on `main` |

Database suites ran on PostgreSQL 16.15, each on a database created for that run. `email-campaign-database` went from 16 to 27 cases; the others are unchanged in count. The skips are the 16 database suites plus 12 tests in four files that need a full project database; those 12 were not run.

## Not checked

- No page was opened in a signed-in browser. The red box, the per-line action and the overlap message are untested on screen.
- No mail sandbox, no staging, no migration runner, no funded trade.
- Migrations 0288, 0289 and 0290 ran only on a scratch database. All three must be applied before this version starts. Applying them first is safe for the version running now: its plain inserts leave `notice_key` empty.
- The backfill in 0290 was exercised on four synthetic lines. No PIN notice has ever been sent, so production should have none to backfill; confirm that on the target before running it.

## Open decisions for the owner

Unchanged: the dollar limits, Terms §2.4 and its date, and the unmeasured "much faster" line in the PIN notice.
