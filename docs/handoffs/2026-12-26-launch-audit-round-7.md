# Developer handoff · launch branch, seventh audit round

| | |
|---|---|
| Implementation commit | `f38a83ce0076be328783e8c42db3c704bb6df84a` |
| Branch | `claude/launch-dec25` |
| Base | `main` at `9a4078ba02bc4d633ecf8261fa904a21a4de8f3f` (unchanged) |
| Previous implementation | `f61ab1c414893570dce2209f72dd60923a40a75d` |
| Responds to | `docs/audits/seeds-f61ab1c.md` on `auditor/reports` |
| Size | 249 files changed against the base; 19 implementation files changed since the previous implementation |
| Migrations | One new: `0291_email_recovery_reviewed.sql`. 0284–0290 are unchanged. |
| Release decision | The owner's. Nothing here is on `main` or deployed. No PIN was reset, no email sent, no switch changed. |

## Responses by criterion (SEEDS-020)

| # | Criterion | Status | What changed | Evidence |
|---|---|---|---|---|
| 1 | Bind the action to the reviewed rows | Fixed in code. Not tried on screen. | The action carries each ticked email's id and the pick-up time shown. The database changes exactly those, or nothing. | 6 in-memory tests, 6 PostgreSQL cases. |
| 2 | Late receipt against a queued replacement | Fixed in code. | One database transaction records the original and cancels the waiting replacement. Only an answer naming the line as sent counts as recorded. | 9 in-memory tests, 7 PostgreSQL cases, two of them on two connections. |
| 3 | Closed-tab reconciliation | Fixed in code. **Not demonstrated in a mail sandbox.** | Unsettled emails show their line reference, the id the log prints. Pasted log lines tick the matching emails. | 3 tests, two rendering the real components. |
| 4 | Accurate status labels | Fixed in code. **Not verified in a signed-in session.** | Failures, emails being sent now and cut-off emails are counted and worded apart. | 6 tests, 3 PostgreSQL cases. |

All three of the auditor's findings were correct. The second was my error in round 6: a branch wrote a note, ignored the result and returned true.

## 1. The action changes what was reviewed

**The cause.** The two recovery functions took a send and chose their own lines when they ran.

**The fix.** Migration 0291 drops `mark_stale_email_sends` and `record_stale_email_sent`. One function replaces them:

`resolve_reviewed_email_sends(_campaign, _lines, _outcome, _note)`

- `_lines` is the list the admin ticked: each line's id and the pick-up time the page showed.
- A line counts only if it is still `sending`, still has that pick-up time, and is 15 minutes old by the database clock.
- If any listed line does not count, the function raises and no line changes. The page says the list changed and to look again.

The page no longer has a bulk button. It lists each cut-off email with a tick box. Nothing starts ticked. Emails the tab holds a receipt for are left out of the list, so they cannot be marked as not sent from that page.

**The auditor's case on the new code** (16 minutes and 14 minutes 58 seconds, then 2.2 seconds pass):

| Observation | Round 6 | Now |
|---|---:|---:|
| Offered to the admin | 1 | 1 |
| Changed by the action | 2 | 1 |
| Members eligible again | 2 | 1 |
| Acceptances after a new send, two members | 3 | 2 |

The same result on PostgreSQL with the real function and `pg_sleep(2.2)`.

**Also tested:** a changed selection with the same count (refused, 0 of 1); the same line picked up again since it was shown (refused); three reviewed lines with one changed (none changes); another send's line, an empty list, and a time cut to milliseconds (all refused).

## 2. A late receipt and a queued replacement

**The fix.** `restore_accepted_email` decides in one transaction and answers with what is now stored:

| Answer | Meaning | Counted as recorded |
|---|---|---|
| `recorded` | The line is sent. | Yes |
| `recorded_replacement_cancelled` | The line is sent. A newer send's waiting line for this member was cancelled. | Yes |
| `recorded_duplicate` | A newer send already emailed this member. Both lines show as sent. | Yes, and the page says the member has two copies |
| `newer_send_in_flight` | A newer send is emailing this member now. Nothing changed. | No. The receipt is kept. |
| `conflict` | The line is in a state this cannot explain. Nothing changed. | No. The receipt is kept. |

`confirmAccepted` asks only this function. A failed call is retried and never counted. The page drops a receipt only when the server reports that line recorded.

**The auditor's case on the new code:**

| After recording the old acceptance | Round 6 | Now |
|---|---:|---:|
| Reported recorded | 1 | 1 |
| Reported as "replacement cancelled" | not reported | 1 |
| Original send, sent / failed | 0 / 1 | 1 / 0 |
| Replacement still waiting | 1 | 0 (cancelled, with a note) |
| Acceptances after sending the replacement send | 2 | 1 |

A second call returns the same answer and changes no row. On PostgreSQL the plain write that round 6 attempted is still refused by the index; the function succeeds.

**Two connections.** If the newer send picks its line up first, the confirmation waits on the row lock and then answers `newer_send_in_flight`. If the confirmation holds the line first, the newer send picks up nothing.

**The duplicate case.** When both emails have gone out, the original is stored as sent with `notice_key` cleared, because the index allows one live line per member. The newer line keeps the member.

## 3. The tab is closed

- Every `sending` row in the archive shows "Ref" and its line id. The cut-off list has a "Line reference" column.
- The log line is unchanged: send id, line id and the mail service's reference. A test checks it holds no address, no receipt and no receipt signature.
- "Find the ones that went out, from the server log" takes pasted log text and ticks the emails it names. Nothing pasted is sent to the server.

**The auditor's case on the new code:** 10 picked up, 8 accepted, saving and release both failed, pick-up order different from the archive's order.

| Observation | Round 6 | Now |
|---|---:|---:|
| Cut-off rows shown | 10 | 10 |
| Logged line ids visible in the markup | 0 of 8 | 8 of 8, in the list and in the table |
| Emails ticked by pasting the log | — | exactly the 8 |
| Final acceptances | — | 10, all unique |
| Final counts, first send / new send | — | 8 sent, 2 failed / 2 sent |

The test uses only the log text and the rendered archive from the moment the tab closes. It ran against the in-memory data API with a mock sender, not a mail sandbox.

## 4. Labels

| Place | Round 6 | Now |
|---|---|---|
| List of sends | "Didn't send" = failed + every `sending` line | "Didn't send" = failed only. New column "Not settled": "2 being sent now · 1 cut off". |
| Line under a send's title | "N cut off or in progress" | "N being sent now" and "N cut off (outcome not known)" separately |
| Status cell | "Interrupted — check before resending", in the failure colour | "Being sent now" or "Cut off: outcome not known", in the warning colour |

`email_campaign_stats` now returns `interrupted` (cut off, 15 minutes) and a new last column `in_progress`. The auditor's check: two lines picked up just now give `interrupted` 0, `in_progress` 2, `failed` 0.

The operator's decision for an unknown outcome is kept: record as sent or mark as not sent, per ticked email, each behind a confirmation.

## Also changed

A refused or skipped email is now counted only after its result is saved. Before, it was counted first.

## Limits that remain

- Up to eight emails are in flight together, so an outage can leave up to eight accepted but unrecorded.
- Receipts still live in the browser tab. After it closes, the log and the reference on each row are the way back.
- "Record as sent" from the cut-off list is the admin's assertion. The log paste helps choose; it does not prove delivery.
- The match on pick-up time is exact. If a client changed the time's precision the action would be refused, never widened.

## Test results

| Check | Result |
|---|---|
| `bunx tsc --noEmit -p tsconfig.json` | exit 0 |
| `bunx vite build --mode development` | exit 0 |
| `bun test` (Bun 1.4.4) | 3,387 in 331 files: 3,119 passed, 268 skipped, 0 failed |
| `scripts/run-database-suites.sh`, twice | 16 suites, 224 cases, all passed both times |
| `scripts/run-database-suites.sh reverse`, twice | 16 suites, 224 cases, all passed both times |
| `scripts/lint-baseline.sh compare origin/main` | 16 errors and 20 warnings on both sides, nothing new |
| `scripts/lint-baseline.sh` | 169 errors and 52 warnings outside formatting, as on `main` |

PostgreSQL 16.15, each suite on a database created for that run. `email-campaign-database` went from 27 to 41 cases. New file `email-recovery-reviewed.test.ts` has 23 tests. The skips are the 16 database suites and 12 tests in four files that need a full project database; those 12 were not run.

**Each fix removed in turn:**

| Change undone | Tests that then fail |
|---|---:|
| Server acts on every cut-off line of the send | 5 of 23 |
| Database ignores the pick-up time and partial matches | 6 of 41 |
| Late confirmation is a plain write that reports success | 5 of 23 |
| Database restores the original without handling the newer send | 4 of 41 |
| Line reference removed from the page | 3 of 23 |
| Summary counts every `sending` line as interrupted | 2 of 41 |

## Not checked

- **No signed-in browser.** I rendered the real table and recovery list to static HTML with synthetic rows and looked at a picture of it. The tick boxes, the paste box, the confirmations and the red box were not operated.
- **No mail sandbox.** Criterion 3's sandbox demonstration is outstanding.
- **The data API.** The pick-up time must come back from the hosted data API at full precision. I tested the round trip on PostgreSQL directly, not through that API.
- No staging, no migration runner, no funded trade.
- Migrations 0288–0291 ran only on scratch databases. All four must be applied before this version starts.
- 0291 drops two functions that only this branch created, and replaces `email_campaign_stats`. The version running now reads that function's columns by name and they are all kept, with one added at the end. I did not test that version against 0291.

## Open decisions for the owner

Unchanged: the dollar limits, Terms §2.4 and its date, and the unmeasured "much faster" line in the PIN notice.
