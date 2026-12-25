# Developer handoff · launch paths, audit fixes, PIN reset, caps off

| | |
|---|---|
| Implementation commit | `8623ff6e12ba01292ffea983cbf9e97a5ec58517` |
| Branch | `claude/launch-dec25` |
| Base | `main` at `9a4078ba02bc4d633ecf8261fa904a21a4de8f3f` (merged in, no conflicts) |
| Responds to | `docs/audits/seeds-e51ec1b_r2.md` on `auditor/reports` (revision 2) |
| Size | 204 files changed against the base |
| Release decision | The owner's. Nothing here is on `main` or deployed. |

## What is in it

Nine commits, oldest first.

1. `272220c` Withdrawal notice follows the approval; Feedback button bottom-left; both floating buttons can be closed.
2. `229d6b2` Account emails reworded; admin page listing every email template.
3. `030fb06` Beta banner, countdown and beta wording removed. Also flipped tester-first constants to open. **Superseded by commit 6**: see "Path states" below.
4. `e6fe567` Lifted four review holds in code. **Superseded by commit 6.**
5. `69d2647` Seeds PIN reset: migration 0284, admin reset button, member notice.
6. `7194810` Audit fixes SEEDS-001, 002, 004–011.
7. `4e6b8c2` Launch paths: every money path is an owner switch. SEEDS-012.
8. `981e7f1` Member swap caps and withdrawal dollar limits off.
9. `8623ff6` Migration journal entries for 0284–0286.

## Path states (read this first)

Commits 3 and 4 opened paths by changing constants. Commit 7 removed those constants. Every gate now asks one switch reader, and each switch starts at what production ran before this branch:

| Starting state | Paths |
|---|---|
| Off | compound TSD routes (`tsd_compound`), native sell-back (`wrapped_sell`), BTC / TSD book (`btc_market`), P2P USDC mirror (`p2p_mirror`) |
| Early access only | THORChain/Maya sends, pool swaps, two-step, Relay, HYPE, TSD → native through Uniswap, Circle, Monero, USDT on TRON, Bitcoin on P2P, PIN approvals, token launches, Starter plan checkout |
| Open (as before) | direct TSD swaps, LI.FI, Stellar/TON/Sui sends, withdrawals |

So deploying this commit opens no path. The owner changes a switch in Admin → Trading → Paths after a funded test; each save is logged.

What commits 3 and 4 still change after commit 7: wording only (banner, countdown, "beta" → "early access", the coming-soon page, terms §2.4 title and date, help centre text).

## Responses by finding

| Finding | Status | What changed | Test |
|---|---|---|---|
| SEEDS-001 | Fixed | Balance rises compared in whole 1e-8 units (`balanceRise`, `quietDepositDust`). | `deposit-rules.test.ts`: exactly ten cents alerts, one unit below is quiet, one above alerts, for USDC, USDT and TSD at five starting balances. Not run in staging. |
| SEEDS-002 | Fixed | Group switches say "for this group". New "Stop real buying for everyone" writes both switches off. Save returns the stored state. Account tile shows the viewer's own effective state. | `ai/access.test.ts`: all four combinations for both audiences; stop-all; saved-and-reloaded state; the tester-off/member-on tile case. |
| SEEDS-003 | Not done | Lending stays closed in code (`LENDING_OPEN = false`); it is not a path switch. Needs the owner's maximum observation span and source age. | — |
| SEEDS-004 | Fixed | `fetchDayStats` reads the whole 24 hours page by page with one cutoff plus the last earlier price. Terminal, REST 24hr and price ticker all use it. A failed read now fails the numbers. | `market-stats.test.ts`: the report's 501-trade table, a day over 1,000 trades, a page-boundary day, earlier price, empty window, failed page. |
| SEEDS-005 | Fixed | Depth API passes its limit to the book builder (max 1,000 a side). Terminal keeps 50. | `market-stats.test.ts`: 101 levels a side at limits 10, 50, 100, 1,000; ordering; equal-price aggregation. |
| SEEDS-006 | Fixed | `fmtPairPrice` shows the pair's precision and never fewer digits than the stored price needs. Used in the terminal, Activity list, cancel prompt, history, both admin tables. | `admin-overview.test.ts`: 0.000012 vs 0.000013 on PLS, HEX, pHEX and a default-precision pair. |
| SEEDS-007 | Fixed | Totals read from every trade; open trades, open orders, authorizations and legs read in full; any failed read throws and the page says unavailable. Intended difference from the public tape is documented at `tradeTotals`. | `admin-overview.test.ts`: 501 settled, an old open trade, called-off matches, failed read. |
| SEEDS-008 | Fixed | Migration 0285 pins `confirm_plan_payment` and `claim_miner_pro_month` to the UTC calendar. | `plans-database.test.ts`: 29/29 on PostgreSQL 16.15 in UTC, America/Montevideo and America/New_York (month end, leap year, 13 months, clock change, early renewal). With the migration line removed the same run fails with the report's 29 March. |
| SEEDS-009 | Fixed | Fixture now loads `p2p_mirror_approval_matches` and `p2p_mirror_consent` first and has the `p2p_trades` columns they read. | 48/48 twice on one database and once on a newly created one. PostgreSQL 16.15, 287 migration files. Not PostgreSQL 18. |
| SEEDS-010 | Fixed | One helper (`lib/clipboard.ts`); success only after the write resolves; a refused clipboard says to copy by hand; memo button has a name and keyboard focus style. All 20 call sites moved. | `clipboard.test.ts`: resolves-then-true, denied, missing clipboard, no direct `navigator.clipboard.writeText` in any page. |
| SEEDS-011 | Fixed | Both home pages take the label and precision from the pair: "TSD per TXC". | `admin-overview.test.ts`. Not compared with the trade page in a browser. |
| SEEDS-012 | Fixed | README status and test instructions rewritten. It states that open/closed is a database switch the repository cannot show. | — |
| SEEDS-013 | Not done | Lint baseline is separate work. | — |

## New database objects

| Migration | Adds |
|---|---|
| 0284 | `team_reset_approval_pins(_actor, _reason)`; `set_approval_pin` continues revision numbering after a reset; event action `reset_by_team`. |
| 0285 | `SET timezone = 'UTC'` on two plan functions. |
| 0286 | `launch_paths`, append-only `launch_path_events`, `set_launch_path(...)`. |

All three are server-only (no grants to `anon` or `authenticated`). Each was run on a disposable PostgreSQL 16.15, not on a copy of production.

## Other behaviour changes to review

- **Caps off.** `SWAP_CAPS_ON = false` and `WITHDRAW_AMOUNT_LIMITS_ON = false`: no Seeds dollar limit on swaps or withdrawals for any member. Unchanged: each withdrawal level's wait, the two-factor rule, the team pause, three waiting at once, approvals, fee caps, price floors.
- **PIN reset.** A plain delete of `approval_pins` rows would stop those members setting a PIN again (the permanent history allows one created/changed event per revision). The reset function avoids that. The notice is sent as an account notice (no unsubscribe link) through the existing campaign tables.
- **HYPE swaps** have their own gate; before, they followed the Relay gate only.
- **Bitcoin on P2P** and **Starter checkout** can now be switched fully off.
- **Request middleware** (`src/start.ts`) awaits a switch refresh before each request; one small read at most every five seconds.

## Test results

| Check | Result |
|---|---|
| `bunx tsc --noEmit -p tsconfig.json` | exit 0 |
| `bunx vite build --mode development` | exit 0 |
| `bun test` (Bun 1.4.4) | 3,166 tests in 319 files: 2,958 passed, 208 skipped, 0 failed |
| `plans-database.test.ts` with its local database | 29/29 |
| `tsd-database-races.test.ts` with its local database | 48/48, three runs |

The 208 skips are suites that need a disposable local PostgreSQL. Of those, only the two above were run for this handoff.

## Not checked

- No page was opened in a signed-in browser: the Paths page, the PIN reset panel, the email templates page, the withdrawal notice, the floating buttons and the home price label are unverified visually.
- No email was sent. No PIN was reset. No path was switched.
- No funded test of any path. No staging deployment.
- The three migrations were not run against production data.
- Whether the server's migrate step reads `drizzle/migrations` and its journal was not confirmed.
- Scheduled jobs: confirmed only that they are HTTP routes, so they pass through the same refresh. Not exercised.

## Open questions for the owner

1. Merge to `main` now, or after re-review of this commit.
2. Terms §2.4 title and "Last updated" date changed in commit 3: confirm or revert.
3. Withdrawal waits were kept. Say if they should go too.
