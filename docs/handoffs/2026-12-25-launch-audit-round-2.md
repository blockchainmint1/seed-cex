# Developer handoff · launch branch, second audit round

| | |
|---|---|
| Implementation commit | `511011d611e896073c8204f86f146e6aab5ec781` |
| Branch | `claude/launch-dec25` |
| Base | `main` at `9a4078ba02bc4d633ecf8261fa904a21a4de8f3f` (unchanged since the last handoff) |
| Previous implementation | `8623ff6e12ba01292ffea983cbf9e97a5ec58517` |
| Responds to | `docs/audits/seeds-8623ff6.md` on `auditor/reports` |
| Size | 214 files changed against the base; 58 files changed since the previous implementation |
| Release decision | The owner's. Nothing here is on `main` or deployed. No PIN was reset, no email sent, no switch changed. |

## Responses by finding

| Finding | Status | What changed | Evidence |
|---|---|---|---|
| SEEDS-014 | Fixed | The P2P trades table is out of the shared schema file again. The TSD suite creates the copy its consent helpers read; the mirror suite keeps building its own from the migrations. | Mirror 9/9 and TSD 48/48 on newly created databases, in file order and in reverse order (table below). |
| SEEDS-015 | Fixed in code. Not sent, not sandboxed. | Each reset is a recorded batch with its member list. The notice audience is one batch. Preview and send use one function, and the send is refused when the recipients changed after the admin's page loaded. Counts are shown separately: affected, to send, already set a new PIN, already sent or waiting, no email address, and delivery (sent, failed, waiting) from the stored message lines. | `team-reset.test.ts`: first send, repeat, earlier reset, new holder, replacement already set, unreachable member, failed earlier send, fingerprint change. `team-reset-database.test.ts` 7/7 on PostgreSQL 16.15. |
| SEEDS-016 | Fixed in code. Not verified in staging. | The page reports saved, server and open pages separately. A save re-reads on the server and returns whether the server holds the new state. A status line shows the server's last good read and warns during a failed read. Open pages ask again every 60 seconds and when the tab is shown. The text on running work was wrong and is corrected (see below). | `paths.test.ts`: real `paths.server.ts` against a stand-in database through a failed first read, a failed later read, recovery, and a save in both directions with a failed re-read. |
| SEEDS-001 | Unchanged | Needs both live notification paths in staging. | Not done here. |
| SEEDS-003 | Unchanged | Lending stays closed. | — |
| SEEDS-004 | Fixed | The window is `[now − 24h, now]`, fixed before the first read. Rows are read by key. A failed read or more than 200,000 rows is an error. Ticker addresses answer JSON 503. | `market-readers.test.ts` runs the real reader: 501 trades; 1,001 trades with a newer trade written before the second page (count stays 1,001); a late trade inside the window (never twice); window edges; unprinted trades; failed page. `market-stats.test.ts`: 199,999 and 200,000 complete, 200,001 refused. |
| SEEDS-005 | Fixed | Every open order is read by key before levels are cut. Best prices, levels and whole-book totals come from the full set. The level-3 feed uses the same read. The depth address fails rather than return part of a book. | `market-readers.test.ts`: 600 asks then 600 bids behind a 1,000-row cap gives 600 a side at limit 1,000, best bid 2.199 at limit 5; one price across pages; an order placed mid-read; failed page. |
| SEEDS-007 | Fixed | Totals are one database statement, `admin_trade_totals` (migration 0287). Lists are read whole by key; a list that can't be read whole fails the page. | `admin-overview-database.test.ts` 5/5: empty table, every status on both sides of the 24-hour line equal to the app's rule, 250,001 trades exact, exact decimal sums, server-only. |
| SEEDS-012 | Fixed | The spot row no longer says the Bitcoin book is paused in prose. Status lists what is not switchable, and the starting state of every switchable path dated 25 December 2026, including withdrawals. It states the dollar limits are off in code. | — |
| SEEDS-013 | Partly | No formatting pass. On the 198 TypeScript files this branch changes, non-formatting diagnostics are 36 on `main` and 36 here (`eslint --rule 'prettier/prettier: off'`). One helper the linter read as a React hook was renamed. | Formatting diagnostics are not baselined. |

Findings 002, 006, 008, 009, 010, 011 were closed in the review and are unchanged.

## What the reviewer should look at first

**Migration 0284 was edited in place.** It has not been applied anywhere. It now adds `approval_pin_reset_batches` and `approval_pin_reset_members` (read-only for the server role), and `team_reset_approval_pins` returns the batch id instead of a count and refuses when no PIN is stored.

**A correction to my previous handoff.** I wrote that switching a path off "stops new starts only". That was wrong. Gates are asked again at later steps, so switching off also refuses the next step of running work:

| Path | Effect on work already started |
|---|---|
| TSD steps inside longer swaps | A swap not yet at its TSD step stops there. A buy ends with nothing sent. A sell that holds USDC keeps it in the member's pocket and the member is told. |
| Cross-network swaps | The second leg of a two-step swap is refused, leaving the in-between coin in the member's pocket. |
| Withdrawals | A withdrawal waiting out its hold is checked again when due and is not sent. |
| P2P USDC payout | Release of open USDC-payout trades is refused. A buyer who has paid waits until it is switched on or a dispute is ruled. A conversion already started carries on. |

These behaviours were not changed. The page now states them. Whether the P2P case should instead let open trades finish is a product decision I have not made.

**Starting states.** `registry.ts` said a failed read "never opens anything". That is only true after a first good read. A newly started server that cannot read the table uses the built-in starting states, four of which are open. The comment and the page now say this.

**Public API behaviour change.** `/api/public/v1/depth`, `/ticker/24hr` and `/ticker/price` now return HTTP 503 with `{"code":-1001,…}` when data cannot be read in full. Before, a failure produced an HTML 500 page or an empty book.

**Not changed, on purpose.**

- The notice text still says Seeds is "much faster". The owner asked for those words; the reviewer asked for unverified performance claims to be left out. Owner decision.
- The BTC / TSD book and P2P USDC payout still have no early-access stage. Their text now says not to open them only to test.
- `fetchOrderBook` still returns an empty book to pages on a failed read (logged). It no longer returns part of one.

## Limits that remain

- Day numbers: a trade whose transaction commits after the read started but carries a time inside the window can be missed by that read and appears in the next. It is never counted twice.
- The admin overview reads every trade leg whole. Past 200,000 legs the page will say unavailable instead of showing a cut list.
- The switch status line describes the server process that answered the page. With more than one process, each has its own copy.

## Test results

| Check | Result |
|---|---|
| `bunx tsc --noEmit -p tsconfig.json` | exit 0 |
| `bunx vite build --mode development` | exit 0 |
| `bun test` (Bun 1.4.4) | 3,228 in 322 files: 3,004 passed, 224 skipped, 0 failed |
| `scripts/run-database-suites.sh` | 15 suites, 183 cases, all passed |
| `scripts/run-database-suites.sh reverse` | 15 suites, 183 cases, all passed |

The plain run and the database run are separate results. The 224 skips are the 15 database suites (Bun also counts their setup hooks) plus 12 tests in four files that need a full project database; those 12 were not run.

Database suites, PostgreSQL 16.15, each on a database created for that run:

| Suite | Passed |
|---|---:|
| `p2p-mirror-database` | 9 |
| `xchain/tsd-database-races` | 48 |
| `spend-expiry-database` | 8 |
| `p2p-release-database` | 12 |
| `utxo/signed-inputs-database` | 7 |
| `trade-issues/replace-dead-database` | 9 |
| `trade-issues/close-unpayable-database` | 7 |
| `btc/native-market-database` | 10 |
| `coin-waitlist-database` | 8 |
| `billing/plans-database` | 29 |
| `billing/plan-grants-database` | 15 |
| `billing/bundle-seller-database` | 6 |
| `approval-pin/team-reset-database` (new) | 7 |
| `admin-overview-database` (new) | 5 |
| `order-close-reason-database` | 3 |

Not run on PostgreSQL 18.

## Not checked

- No page was opened in a signed-in browser.
- No staging deployment: a member page left open across a switch change, both deposit alert paths, and the email in a mail sandbox are all untested.
- The server's migration runner was not exercised. The journal lists 0284–0287 in increasing order.
- No funded test of any path.

## Open decisions for the owner

1. Confirm removing the dollar limits on swaps and withdrawals. This takes effect on deploy without touching any switch.
2. Terms §2.4 title and date.
3. The "much faster" sentence in the PIN notice.
4. Whether switching P2P USDC payout off should still let open trades finish.
