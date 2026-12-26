# Developer handoff · launch branch, fourth audit round

| | |
|---|---|
| Implementation commit | `9a9c39e984852adae46ff871412dc6464c9dc69c` |
| Branch | `claude/launch-dec25` |
| Base | `main` at `9a4078ba02bc4d633ecf8261fa904a21a4de8f3f` (unchanged) |
| Previous implementation | `0b96f7b086e91ba9b33aebea3350c8db64e2f821` |
| Responds to | `docs/audits/seeds-0b96f7b.md` on `auditor/reports` |
| Size | 231 files changed against the base; 27 implementation files changed since the previous implementation |
| Migrations | One new: `0288_prepare_email_campaign.sql`. 0284–0287 are unchanged. |
| Release decision | The owner's. Nothing here is on `main` or deployed. No PIN was reset, no email sent, no switch changed. |

## Responses by finding

| Finding | Status | What changed | Evidence |
|---|---|---|---|
| SEEDS-017 | Fixed in code. Not tried on screen or in a mail sandbox. | Campaign preparation is atomic. An unfinished send has explicit recovery actions in the archive. | `email-campaign-database.test.ts` (new, 8 tests on PostgreSQL) and `email-campaign-recovery.test.ts` (new, 10 tests on the real send code). |
| SEEDS-018 | Fixed in code. Not run with two accounts. | The early-access rule is applied before matching and to what the book shows. The instructions describe it. | `btc/early-book.test.ts` (new, 11 tests on the real matcher query, book readers and leg gate). |
| Lint | Fixed | The unnecessary escape in `team-reset-readers.test.ts` is gone. | 16 errors and 20 warnings on `main` (183 existing files) and here (212 files), no new combination. |
| SEEDS-001, 003, 013, 015, 016 | Unchanged | Staging checks, lending, formatting baseline. | Not done here. |

## SEEDS-017 in detail

**The cause.** `createCampaign` wrote the campaign, then the lines in groups of 500. An error in a later group returned before the count check, leaving the earlier lines `queued` in a send the page never started. The notice then counted them as already notified.

**Preparation is now one transaction.** `prepare_email_campaign(_campaign jsonb, _people jsonb)` inserts the campaign and every line and returns the id. It raises, and so saves nothing, on any bad row, a repeated address, an empty list, or a saved count that differs from the list. It is `SECURITY INVOKER` and executable by the server role only. `createCampaign` calls it and no longer inserts from the app. The count check after it is kept.

**Recovery for a send that stops after it was saved.** This case existed before and had no action: the page closes during delivery, or a batch is cut off.

| State of a line | What the archive offers | Effect |
|---|---|---|
| Waiting (`queued`) | Send to the ones waiting | The same batch sender carries on. Each line is claimed in the database before it is sent. |
| Waiting (`queued`) | Cancel the ones waiting | Lines become `skipped` with a note. Those people are eligible for a new send. |
| Cut off (`sending`), send started 15 or more minutes ago | Mark as not sent | Lines become `failed` with a note saying they may have gone out. Those people are eligible again. |
| Cut off (`sending`), send started less than 15 minutes ago | Nothing yet | The page says a batch may still be running. |

The archive view also read only the first 1,000 lines of a send. It now reads every line and shows the counts by status.

**One judgment call.** A line cut off mid-send may or may not have been delivered. I did not resend those automatically. Marking them as not sent is an explicit admin action and the page states that anyone whose email did go out would get a second copy.

**The auditor's reproduction, as run on the new code:**

| Observation | Before | Now |
|---|---:|---:|
| Initially eligible | 501 | 501 |
| Still queued after the failed write | 500 | 0 |
| Eligible at the next preview | 1 | 501 |
| Messages in the retry campaign | 1 | 501 |
| Stranded waiting lines after the retry | 500 | 0 |

**Other cases covered.**

| Case | Result |
|---|---|
| 1, 500, 501 and 1,001 recipients on PostgreSQL | One campaign, that many `queued` lines, that many distinct addresses |
| Row 501 of 600 is refused by the table | Error. No campaign and none of the first 500 |
| Repeated address at row 650 of 700; a row with no subject; empty list; bad kind | Error. Nothing saved |
| Statement cancelled part-way through 5,000 rows | Error. Nothing saved. The same list then saves whole |
| Delivery stops after the first batch of 1,001, then carries on | All 1,001 sent once, in one campaign |
| Delivery stops after the first batch, then cancel | Only the unsent are eligible; a new send reaches them once; nobody twice |
| A batch cut off mid-send | Not offered again until marked; marking is refused before 15 minutes; after marking and a new send, everyone has exactly one |
| Count mismatch after saving | Kept from the last round: lines cancelled, nothing sent |

## SEEDS-018 in detail

I chose to apply the policy before matching, as the report allows, instead of only rewording the page.

**Rule.** While the BTC / TSD book is in early access, an order belongs to the book only if its owner is in early access now. This covers orders placed while the book was open and orders of a member later removed from the group.

| Place | Change |
|---|---|
| Matcher (`opposingBook`) | Takes the eligible owners and filters in the query, before its 25-row cut, so ineligible orders cannot crowd out eligible ones. |
| Price shown at the approval tap | Uses the same filtered candidates. |
| Book, public depth, full-depth feed | `readOpenOrderRows` drops orders that are not part of the book. |
| Failure | If the group cannot be read, the matcher refuses and the book is unavailable. It is never shown unfiltered. |
| The orders themselves | Not cancelled. They stay the owner's, can be cancelled by the owner, and return if the book opens again. |

New file: `src/lib/btc/early-book.server.ts`. The two-party check before the first payment stays as a second line of defence.

**The demonstration the report asked for** (`early-book.test.ts`, first test): a public resting sell at 90,000, a switch to early access, a new eligible sell at the same price. The matcher's candidates for an eligible buyer are the eligible order only. The book shows one unit at 90,000. Switching back to open restores both.

**How the operator identifies an executable test book.** In early access the book on `/trade` is the executable book. The Paths instructions now say the book should be empty or show only the test accounts' orders before starting.

**First payment already recorded.** The real `reservePocketLeg` is run up to its gate: with nothing sent it is refused when off, and in early access unless both sides are in the group; with a first payment recorded it passes in all three states.

**Wording corrected.** The Paths test steps no longer say early-access accounts "can only match each other" as a consequence of who may place orders. They state the rule above. A member outside early access is told an earlier order is off the book and still theirs.

## Limits that remain

- A member outside early access sees their own order in "my orders" as open while it is off the book. The message on the page explains it; the order row itself is not marked.
- The early-access lookup adds two reads to each BTC / TSD book read while that stage is on. Other markets and other states are unaffected.
- Recovery thresholds use the time the send was started, because a line has no "claimed at" time. A very long send could show a healthy batch as cut off after 15 minutes; the action is manual and its text says what it risks.
- The limits in the earlier handoffs still apply.

## Test results

| Check | Result |
|---|---|
| `bunx tsc --noEmit -p tsconfig.json` | exit 0 |
| `bunx vite build --mode development` | exit 0 |
| `bun test` (Bun 1.4.4) | 3,286 in 327 files: 3,052 passed, 234 skipped, 0 failed |
| `scripts/run-database-suites.sh` | 16 suites, 191 cases, all passed |
| `scripts/run-database-suites.sh reverse` | 16 suites, 191 cases, all passed |
| Non-formatting lint on the changed TypeScript files | 16 errors and 20 warnings on both sides |

Database suites ran on PostgreSQL 16.15, each on a database created for that run. The new suite is `email-campaign-database` (8). The other 15 have the same counts as before. The 234 skips are the 16 database suites plus 12 tests in four files that need a full project database; those 12 were not run.

## Not checked

- No page was opened in a signed-in browser. The recovery buttons, the counts line and the early-access book are untested on screen.
- No mail sandbox, no staging, no migration runner, no funded trade, no two-account run of either stage.
- Migration 0288 ran only on a scratch database. It must be applied before this code runs, or every send fails with "Couldn't save this email".

## Open decisions for the owner

Unchanged: the dollar limits, Terms §2.4 and its date, and the unmeasured "much faster" line in the PIN notice.
