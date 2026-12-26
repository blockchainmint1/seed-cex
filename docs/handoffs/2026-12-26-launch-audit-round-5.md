# Developer handoff · launch branch, fifth audit round

| | |
|---|---|
| Implementation commit | `5c31965a781e4a0a4e7d577c699174f3757deaca` |
| Branch | `claude/launch-dec25` |
| Base | `main` at `9a4078ba02bc4d633ecf8261fa904a21a4de8f3f` (unchanged) |
| Previous implementation | `9a9c39e984852adae46ff871412dc6464c9dc69c` |
| Responds to | `docs/audits/seeds-9a9c39e.md` on `auditor/reports` |
| Size | 238 files changed against the base; 20 implementation files changed since the previous implementation |
| Migrations | One new: `0289_email_claim_time.sql`. 0284–0288 are unchanged. |
| Release decision | The owner's. Nothing here is on `main` or deployed. No PIN was reset, no email sent, no switch changed. |

## Responses by finding

| Finding | Status | What changed | Evidence |
|---|---|---|---|
| SEEDS-015 | Fixed in code. Not rehearsed in a mail sandbox. | The notice is checked again before every batch, resumed batches included. | `approval-pin/notice-batch-check.test.ts` (new, 11 tests, the auditor's two cases first). |
| SEEDS-017 | Fixed in code. Not tried on screen. | "Cut off" is measured from each line's own pick-up. A known success is always recorded as sent. | `email-campaign-recovery.test.ts` (15 tests, 5 new) and `email-campaign-database.test.ts` (16 tests on PostgreSQL, 8 new). |
| SEEDS-013 | Baseline documented. Existing diagnostics not fixed. | `docs/lint-baseline.md` and `scripts/lint-baseline.sh`. | 169 errors and 52 warnings outside formatting on `main` and here. |
| SEEDS-018 | Accepted last round | No change. | |
| SEEDS-001, 003, 016 | Unchanged | Staging checks and lending. | Not done here. |

## SEEDS-015 in detail

**The cause.** Eligibility was decided once, when the list was approved and saved. `sendCampaignBatch` rechecked newsletter choices but never asked whether a member of a PIN notice had since set a PIN.

**The fix.** `sendCampaignBatch` is the only place an email leaves from a send. For an account notice it now calls `pinNoticeSkips` after picking up a batch and before sending any of it. The archive's "send to the waiting" button calls the same function, so a resumed batch is covered.

| A saved line is skipped when the member | Note kept on the line |
|---|---|
| Has a PIN again | "Set a new PIN before this was sent, so the notice no longer applies." |
| Is no longer in this reset | "Not part of this PIN reset." |
| Has this notice `sent` or `sending` in another send | "Already sent this notice, or being sent it, in another send." |

- **Never expands.** The check only removes lines from the batch it was handed. A member added to the reset after approval waits for a new send.
- **Own lines.** Prior delivery is read from other sends of the same reset only. The send's own `queued` and `sending` lines are not counted against it.
- **Incomplete check.** Every read is whole or it throws. On a throw the batch's lines go back to `queued`, nothing is sent, and the admin is pointed to the archive to carry on or cancel.
- **Skipped lines.** `skipped` does not count as notified, so the preview shows that member under "already set a new PIN".

**The auditor's cases on the new code:**

| Case | Sent | Skipped | Further sends on retry |
|---|---:|---:|---:|
| 26 prepared, one sets a PIN before the first batch | 25 | 1 | 0 |
| 41 prepared, 40 sent, the last waiting member sets a PIN, resume | 40 | 1 | 0 |

In both, the preview, the archive counts and the mock deliveries agree. With the check removed, 9 of the 11 tests fail.

**Other cases covered:** a PIN set between two later batches; each of three reads failing (twice, then a clean retry sends 25 once); a line in another send in each of four states (`sent` and `sending` skip, `failed` and `queued` do not); a send of a different reset not counting; a member removed from the reset; a member added after approval.

## SEEDS-017 in detail

**The cause.** A line had no pick-up time, so the age of the send stood in for it.

**The fix.**

| Part | Change |
|---|---|
| Migration 0289 | Adds `email_messages.claimed_at`. `claim_email_batch` sets it. A constraint refuses `sending` without it. |
| Lines already `sending` at migration time | Their 15 minutes start when the migration runs. |
| Marking as not sent | New `mark_stale_email_sends`: only `sending` lines picked up 15 or more minutes ago, by the database clock. Server role only. |
| Server action | Calls that function. The age of the send is no longer read. If nothing was stale and lines are still `sending`, it refuses and changes nothing. |
| Archive | Counts each `sending` line as cut off or in progress from its own pick-up time. |
| Concurrent success | If the mail service accepts an email and the line is no longer `sending` because it was marked meanwhile, the line is set back to `sent`. |

**The auditor's reproduction on the new code:** an hour-old send, one waiting message, the mock sender paused.

| Observation | Before | Now |
|---|---|---|
| Archive while the email is in flight | 1 interrupted, 0 in progress | 0 interrupted, 1 in progress |
| Manual recovery | 1 row set to failed | Refused, nothing changed |
| After the sender reports success | 1 failure in the archive | 1 sent, counted once |
| Notice planner | Offers the recipient again | Does not |

**Boundaries tested**, for a send prepared now and one prepared an hour ago and resumed:

| Time since pick-up | Result |
|---|---|
| 0 | Not marked |
| 14 minutes | Not marked |
| 14 minutes 59 seconds | Not marked |
| 15 minutes | Marked |

The same four points pass on PostgreSQL against the real function and in the display rule. An old cut-off line sharing a send with a batch picked up now: only the old line is marked.

The operator decision is kept for unknown outcomes. A line cut off for 15 minutes is still only marked by an explicit admin action, with the warning that it may have gone out.

## SEEDS-013

`docs/lint-baseline.md` records formatting apart from everything else, the per-rule counts, and why formatting is recorded per release and not enforced per change. `scripts/lint-baseline.sh compare origin/main` is the per-change check and exits 1 on a new diagnostic. I ran it after the last TypeScript edit.

## Smaller changes

- Tests that start a process per case carry a 180-second timeout. The auditor saw five exceed the default five seconds under load.
- The send harness for these tests moved to `src/lib/testing/email-send-harness.ts`.
- The page reports how many emails were left out because they no longer apply.

## Limits that remain

- The check runs once per batch of up to 40. A member who sets a PIN in the seconds between the check and their own email still receives it.
- The fallback that records a known success acts only on a line carrying the "marked as not sent" note. With the 15-minute rule that state should not arise; the fallback is a second line of defence.
- A cut-off line whose email did go out, and which an admin then marks as not sent, is offered again. That is the operator decision the report asks to keep.
- The limits in the earlier handoffs still apply.

## Test results

| Check | Result |
|---|---|
| `bunx tsc --noEmit -p tsconfig.json` | exit 0 |
| `bunx vite build --mode development` | exit 0 |
| `bun test` (Bun 1.4.4) | 3,309 in 328 files: 3,068 passed, 241 skipped, 0 failed |
| `scripts/run-database-suites.sh` | 16 suites, 199 cases, all passed |
| `scripts/run-database-suites.sh reverse` | 16 suites, 199 cases, all passed |
| `scripts/lint-baseline.sh compare origin/main` | 16 errors and 20 warnings on both sides, nothing new |
| `scripts/lint-baseline.sh` | 169 errors and 52 warnings outside formatting, as on `main` |

Database suites ran on PostgreSQL 16.15, each on a database created for that run. Only `email-campaign-database` changed (8 to 16 cases). The skips are the 16 database suites plus 12 tests in four files that need a full project database; those 12 were not run.

## Not checked

- No page was opened in a signed-in browser. The archive counts, recovery buttons and skip notes are untested on screen.
- No mail sandbox, no staging, no migration runner, no funded trade.
- Migrations 0288 and 0289 ran only on a scratch database. Both must be applied before this version starts: every send needs 0288, and the email history reads the column 0289 adds. Applying them first is safe for the version running now.

## Open decisions for the owner

Unchanged: the dollar limits, Terms §2.4 and its date, and the unmeasured "much faster" line in the PIN notice.
