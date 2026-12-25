# SEEDS · Application-wide functional review

**Changes requested** · Revision 2 · [main at e51ec1b30d0d0d090f84916106a2627584a08f99](https://github.com/blockchainmint1/seeds/commit/e51ec1b30d0d0d090f84916106a2627584a08f99)

[First-parent comparison](https://github.com/blockchainmint1/seeds/compare/9502477415f801bd8ab399ad1e00b254ea7ae1fe...e51ec1b30d0d0d090f84916106a2627584a08f99) · [Initial deposit review](seeds-e51ec1b.md) · [Audit index](README.md)

## Decision

Hold release sign-off for this revision. First address the AI switch whose label promises a wider effect than its handler, and the age of observations used in lending decisions. Restore the TSD database test setup before relying on swap regression results. Fix public market numbers before using them for trading decisions. No production transaction, incorrect payout or actual financial loss was established.

The earlier review covered a three-file change against parent `9502477415f801bd8ab399ad1e00b254ea7ae1fe`. This review covers the wider snapshot. Only SEEDS-001 concerns the alert change. The other observations concern existing behavior and are not attributed to that commit. No developer handoff under docs/handoffs was available. The parent diff changed no dependency or schema files.

## Findings by release priority

High means a financial decision or operational control needs correction before enabling the affected workflow. Medium means incorrect user-visible behavior or missing release evidence. Low means supporting documentation or maintenance work. All findings are open. Items based on synthetic data describe reproducible behavior, not production incidence.

### SEEDS-002 · High · The AI stop button describes the wrong audience

[Admin actions](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/routes/_authenticated/admin.ai.tsx#L44-L54) · [Button text](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/routes/_authenticated/admin.ai.tsx#L124-L137) · [Settings write](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/ai/ai.functions.ts#L435-L452) · [Availability test](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/ai/access.test.ts#L4-L8) · [Member display](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/routes/_authenticated/account.ai.tsx#L75-L106)

“Switch off for everyone” sends only the tester flag. The server preserves the other member setting. The existing test confirms ordinary members remain eligible when their switch is on and the tester switch is off. In that same state a tester can see “Buying On” because the fallback reads the member switch. An operator could think all buying had stopped. Eligibility alone does not establish that a trade can or did run.

**Close when** each group control names its actual scope and the account page shows the effective state for that viewer. Test all four switch combinations for both audiences, including a saved change and reload. If a global stop is offered, demonstrate that it stops both groups and reports their resulting states.

### SEEDS-003 · High for lending · Old price observations can count as recent

[Sampling intent](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/loans/rules.ts#L53-L56) · [Price window](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/loans/rules.ts#L154-L174) · [Collection](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/loans/loans.server.ts#L63-L85) · [Decision](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/loans/loans.server.ts#L544-L552) · [Quote time](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/cmc.server.ts#L90-L101)

The comment describes six checks over about 30 minutes. The function checks the newest timestamp and the count of observations. A local call to `referencePrice` with one current price of 2 and five prices of 1 aged 24 hours to 24 hours 20 minutes returned fresh and enough, with median 1. After a sampling interruption, old observations can dominate the median. The collector also keeps the price without the provider's update time and the [database](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/drizzle/migrations/0068_seeds_lend_loans.sql#L178-L184) dates the observation at insertion. This matters because the median contributes to a liquidation decision. Lending availability was not established.

**Close when** the owner specifies a maximum observation span and source age. Add test cases for a polling outage, an outdated feed, a missing source time, and six timely observations. The first three must defer any decision needing fresh prices until the documented conditions are met. Verify the normal case still works. Keep lending on hold until demonstrated.

### SEEDS-004 · Medium · The 24-hour ticker combines different sets of trades

[Trade query](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/market.server.ts#L132-L171) · [Statistics](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/market-stats.ts#L5-L23) · [REST ticker](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/api/v1.server.ts#L157-L181) · [Terminal](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/components/trade/TradeTerminal.tsx#L448-L462)

The terminal and ticker derive base volume and price statistics from 200 rows. The ticker independently computes count and quote volume from 500. I ran the application builders against an in-memory data client with 501 eligible one-unit trades in the last hour. The oldest price was 2 and all others were 1. There was no earlier trade.

| Metric | Builder output | Full window |
|---|---:|---:|
| Trades | 500 | 501 |
| Base volume | 200 | 501 |
| Quote volume | 500 | 502 |
| High | 1 | 2 |
| Change | 0% | −50% |

**Close when** all fields use one complete time window with one cutoff and the correct prior price. Verify the table above, an empty window, an earlier price, and a day exceeding 1,000 trades. Compare terminal, REST and stream results for the same snapshot.

### SEEDS-005 · Medium · REST order-book depth stops at 50 levels

[API guide](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/routes/api/index.tsx#L98-L102) · [Request handling](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/routes/api/public/v1/depth.ts#L9-L14) · [Book cap](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/market.server.ts#L36-L38) · [Truncation](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/market.server.ts#L70-L76) · [REST builder](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/api/v1.server.ts#L135-L143)

The endpoint documents a default of 100 and accepts up to 1,000. Its shared display helper trims each side to 50 before the requested limit is applied. With 101 distinct bid levels the actual builder returned 50 for a limit of 100. Consumers can underestimate liquidity.

**Close when** the public contract and returned depth agree. With 101 distinct levels per side verify limits 10, 50, 100 and 1,000, including ordering and aggregation at equal prices. Preserve the terminal's intended 50-level view.

### SEEDS-006 · Medium · Activity collapses distinct order prices

[Pair definitions](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/chains.ts#L444-L477) · [Terminal](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/components/trade/TradeTerminal.tsx#L134) · [Activity](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/routes/_authenticated/activity.tsx#L311-L322) · [History](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/routes/_authenticated/activity.tsx#L375-L378) · [Formatting](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/format.ts#L1-L5)

At quantity 100,000, both 0.000012 and 0.000013 passed the TSD [entry helper](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/order-filters.ts#L15-L42). Each rendered as 0.00001 under Activity's default formatter, including the cancellation prompt. The PLS terminal distinguishes them. The order ID still identifies the order, but the displayed price can mislead a member deciding which one to cancel.

**Close when** both values remain distinguishable in the terminal, activity list, cancellation confirmation, history and [admin market view](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/routes/_authenticated/admin.markets.tsx#L45). Test PLS, HEX, pHEX and a default-precision pair.

### SEEDS-007 · Medium · Admin totals omit older trades

[Overview query](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/admin.functions.ts#L134-L149) · [Totals](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/admin.functions.ts#L177-L199) · [Overview labels](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/routes/_authenticated/admin.index.tsx#L41-L50)

The overview selects the newest 500 trades before deriving all-time, daily and open counts. Even 501 settled trades produce an all-time count of at most 500. An older open trade can disappear from the open count. Missing result data also falls back to an empty array, so failed reads can resemble zero activity.

**Close when** totals are independent of the recent list. Verify 501 settled rows, an older open row, a called-off match and a failed read. Show unavailable data distinctly from a genuine zero. Document any intentional differences from the public trade filter.

### SEEDS-008 · Medium · Plan renewals depend on database time zone

[Payment period](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/drizzle/migrations/0258_plans_starter_pro_13_months.sql#L34-L35) · [Renewal assertion](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/billing/plans-database.test.ts#L66-L70)

The existing test renewing an expired plan at 1 March 2027 00:00 UTC expects 1 April 00:00 UTC. PostgreSQL 18.7 in America/Montevideo returned 29 March 00:00 UTC. The same suite passed 11/11 after changing only the disposable database time zone to UTC. Calendar arithmetic on a timestamp with time zone uses the session calendar. The observed difference is three days of access. Production time zone is unknown.

**Close when** the billing calendar is explicit and invariant across sessions. Run the same inputs in UTC, America/Montevideo and a daylight-saving zone. Check end-of-month, leap-year, 13-month and early renewals against agreed dates.

### SEEDS-009 · Medium · TSD regression suite cannot initialize

[Fixture setup](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/xchain/tsd-database-races.test.ts#L82-L91) · [Test schema](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/scripts/tsd-race-schema.sql) · [Migration 0263](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/drizzle/migrations/0263_p2p_usdc_mirror_foundation.sql#L48-L73)

Twice the isolated setup stopped on a missing `public.p2p_mirror_consent(tsd_routes)` function. The suite imports selected functions from migration history, and newer definitions depend on the mirror helper. All 48 cases remain unverified. This failure concerns the test fixture. It does not establish a production swap failure.

**Close when** the unmodified test command on an empty disposable database loads all current dependencies in order and runs 48/48 cases twice, including a clean rebuild. Record the database version and migration set. Validate the full release migration sequence separately in staging.

### SEEDS-001 · Medium · Open on re-review · Ten-cent deposit alert

[Earlier evidence](seeds-e51ec1b.md) · [Watcher](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/alerts.server.ts#L338-L355) · [Threshold](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/activity/deposit-rules.ts#L214-L226)

The same revision still compares a floating-point difference to 0.10. A balance increase from 10.00 to 10.10 produces a smaller binary value and can remain silent. The [roadmap](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/roadmap.md#L1-L6) claims boundary coverage. The 21 passing tests exercise direct receipt amounts and do not close the subtraction case.

**Close when** a ten-cent balance increase alerts exactly once for each supported stablecoin, the smallest step below stays silent and advances the baseline, the step above alerts, and unchanged balances do not repeat. Verify both paths in staging. The independent build condition from revision 1 is now satisfied.

### SEEDS-010 · Medium · Copy success appears before the browser confirms it

[Payment memo](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/routes/_authenticated/p2p.trade.$id.tsx#L173-L180) · [Linked wallet](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/components/wallet/HmeWalletLinkCard.tsx#L128-L137) · [Deposit comparison](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/routes/_authenticated/account.balances.deposit.tsx#L94-L97)

The P2P memo and wallet identity controls report success immediately after requesting a clipboard write. A rejected write leaves the previous clipboard text in place. The memo icon button also lacks an accessible name. The newer deposit control already awaits the write.

**Close when** success appears only after the write resolves. Simulate a denied or unavailable clipboard and provide a manual copy path. Verify the memo button has an accessible name and works from the keyboard.

### SEEDS-011 · Medium · Homepage identifies the wrong quote asset

[Homepage](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/routes/index.tsx#L42-L50) · [Query](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/components/home/StudioHome.tsx#L92-L95) · [Label](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/components/home/StudioHome.tsx#L145) · [Alternate page](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/routes/home2.tsx#L63-L66) · [Pair registry](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/chains.ts#L366-L384)

Both home views query TSD_TXC, whose base is TXC and quote is TSD, then label the result USDC/TXC. This misidentifies the price source.

**Close when** both views derive the label from the selected pair. Verify “TSD per TXC” against the trade page using a known price and the empty state.

### SEEDS-012 · Low · Published status and test instructions need reconciliation

[README](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/README.md#L67-L96) · [Direct swap setting](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/xchain/tsd-route.ts#L27-L33) · [Swap explanation](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/routes/swap.tsx#L748-L751) · [AI account states](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/routes/_authenticated/account.ai.tsx#L86-L107)

The preliminary documentation concerns remain open. The README lists 272 tests in 25 files, describes AI as paper only and groups TSD routes under an admin pilot. The application distinguishes group settings, direct member routes and paused internal routes. The code alone does not establish live availability.

**Close when** the release notes identify enabled groups and route types using dated deployment evidence, and the README points to current test results with skips shown separately.

### SEEDS-013 · Low · Source lint is too noisy to identify new regressions quickly

[Project scripts](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/package.json#L6-L13) · [Lint configuration](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/eslint.config.js#L1-L25)

ESLint across src returned 39,406 errors in 1,107 files and 52 warnings. Prettier accounted for 39,237 errors, leaving 169 other errors. These counts are diagnostics, not a count of runtime defects.

**Close when** a repeatable check distinguishes formatting from other diagnostics, records any accepted baseline and rejects new errors. Review formatting separately from behavioral fixes.

## Evidence and limits

The repository contains 1,363 tracked files under src, including 899 library files, 210 route files and 190 component files. I inventoried 284 Drizzle SQL migrations. I reviewed selected implementations and their callers in depth, with automated checks across the wider tree. This was not a line-by-line review of every file, a production audit, a penetration test or a cryptographic assessment.

| Independent check | Result |
|---|---|
| TypeScript and build | `tsc --noEmit` and `bun run build` exited 0 on an archived copy of this commit. The generated route tree matched the checkout. The build emitted warnings including deprecated input validators. |
| Source lint | `eslint src -f json` examined 1,266 files and exited 1. See SEEDS-013. |
| Navigation | 609 literal internal href/to references checked against 207 generated full paths and public files. No unresolved literal in that scan. Dynamic links, search parameters and runtime redirects still need browser coverage. |
| Interface | Static JSX inspection across 340 TSX files included 219 native buttons and 34 native images. Reviewed copy controls, price formatting and status labels. No screen-reader, mobile layout or browser session certification. |
| Default suite | Bun 1.5.0 with frozen-lock dependencies installed with lifecycle scripts ignored. 3,045 tests in 311 files, 2,880 passed, 165 skipped, zero failures, 13,888 assertions. The existing suite includes tests labeled live read-only. Its result is not a wholly offline run. |
| Additional checks | Disposable PostgreSQL 18.7 with synthetic fixtures, a mocked market data client, and direct calls to pure helpers. No staging deployment, real transfer, provider settlement or signed-in end-to-end journey. |

### What the default test run covered

Test file names were grouped by feature for orientation. These counts show test outcomes, not percentages of lines or business scenarios covered.

| Area | Files | Passed | Skipped |
|---|---:|---:|---:|
| Trading and settlement | 27 | 193 | 19 |
| Market data and APIs | 13 | 143 | 0 |
| Wallet, history and transfers | 70 | 700 | 17 |
| Swaps and bridges | 53 | 464 | 49 |
| Peer trading and lending | 18 | 133 | 21 |
| AI and plans | 22 | 200 | 32 |
| Account lifecycle | 20 | 232 | 2 |
| Operations and presentation | 21 | 244 | 5 |
| Other shared and product rules | 67 | 571 | 20 |
| **Total** | **311** | **2,880** | **165** |

### Accounting for the 165 skips

- **105 passed in additional runs.** Bundle seller 6, plan grants 15, billing 11 in UTC, Bitcoin market 10, coin waitlist 8, order closure 3, P2P mirror 9, P2P release 12, spend expiry 8, trade issue closure 7, replacement 9 and signed inputs 7. Billing required the fixture roles and had one time-zone-dependent failure outside UTC. These are separate runs, not a single clean full integration run.
- **48 blocked** during TSD suite initialization under SEEDS-009.
- **12 unrun** across ads portal 5, approval PIN 2, privacy 4 and wrapped route 1. No conclusion on those cases.

### Scope by workflow

| Workflow | Evidence examined | Remaining proof |
|---|---|---|
| Entry, account and wallet | Route resolution, group state, balance age display, deposit selection, clipboard handling and transfer confirmation parsers | Signed-in desktop and mobile journeys through linking, recovery, deposit and withdrawal using controlled test accounts |
| Spot, orders, settlement and APIs | Pair definitions, entry filters, ticker, depth, Activity, admin reporting, local database order and trade fixtures | Verify totals against staging records, partial fills, cancellations and multi-page history |
| P2P and loans | Payment instructions, local mirror and release suites, loan marks, health and default timing | Controlled test of payment messaging, dispute outcomes and price-feed interruptions |
| Swaps and bridges | Route availability, existing protocol suites, TSD schema and dependency trace | Restore database tests and verify provider transitions under staged conditions |
| AI, subscriptions and reminders | Audience switches, daily scheduling, plan rules, renewal SQL and grants | Verify actual group settings, reminder delivery and provider checkout reconciliation |
| Operations and secondary features | Admin overview, build, routes, content and tests touching ads, referrals, listings, help, notifications and events | These received less manual review. Check content publishing, mail delivery, event checkout, third-party availability and responsiveness in staging. |

## Release order

1. Keep the affected financial workflows on hold. Resolve SEEDS-002 and SEEDS-003 and restore SEEDS-009 before evaluating readiness.
2. Correct SEEDS-001, SEEDS-004 through SEEDS-008, SEEDS-010 and SEEDS-011. Include the named regression cases. Track SEEDS-012 and SEEDS-013 with the release evidence.
3. Rebuild from a clean checkout. Verify migrations and time-zone behavior on a representative disposable database, rerun the default and additional suites and account for every remaining skip. Test the staged journeys above with controlled data.
4. Submit a new implementation SHA and handoff with responses by finding ID. The owner decides on release after re-review. This verdict applies only to the SHA above.
