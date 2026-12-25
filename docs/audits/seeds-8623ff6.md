# SEEDS launch review · Changes requested

**Hold the merge of `claude/launch-dec25`.** The P2P mirror suite now fails to start. The reset notice can reach members outside the current reset. The market fixes pass the original examples but still produce incomplete results with larger or changing data sets. Keep the reset, email, production switch changes and deployment on hold.

| Reference | Verified revision |
|---|---|
| Implementation reviewed | [8623ff6e12ba01292ffea983cbf9e97a5ec58517](https://github.com/blockchainmint1/seeds/commit/8623ff6e12ba01292ffea983cbf9e97a5ec58517) |
| Source and handoff | `claude/launch-dec25` at [4b9b968fd7428823ce721ecc5a2e7f5f23e37f12](https://github.com/blockchainmint1/seeds/blob/4b9b968fd7428823ce721ecc5a2e7f5f23e37f12/docs/handoffs/2026-12-25-launch-paths-audit-fixes.md) |
| Base and merge base | [main 9a4078ba02bc4d633ecf8261fa904a21a4de8f3f](https://github.com/blockchainmint1/seeds/commit/9a4078ba02bc4d633ecf8261fa904a21a4de8f3f) |
| Scope | [204 files changed, 3,268 additions and 760 deletions](https://github.com/blockchainmint1/seeds/compare/9a4078ba02bc4d633ecf8261fa904a21a4de8f3f...8623ff6e12ba01292ffea983cbf9e97a5ec58517). The later tip adds only the handoff. |
| History | [Initial deposit review](seeds-e51ec1b.md) · [Application review](seeds-e51ec1b_r2.md) · [Index](README.md) |

This verdict applies to the implementation above. I checked the diff, traced the affected workflows and ran targeted tests on an archive of that commit. The package manifest and lockfile did not change from the base. The new database migrations and the behavior of the deployment runner are release dependencies.

## New findings

### SEEDS-014 · Medium · Open · P2P mirror regression suite fails during setup

[Shared schema](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/scripts/tsd-race-schema.sql#L25) · [Mirror setup](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/p2p-mirror-database.test.ts#L68-L85) · [TSD setup](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/xchain/tsd-database-races.test.ts#L82-L92)

The mirror suite creates `public.p2p_trades`, then imports the shared schema. The TSD fixture fix added another creation of that relation. On separate, empty PostgreSQL 18.7 databases the base passed nine cases and the implementation failed twice with “relation p2p_trades already exists” before any case ran. This is a test regression. It does not prove that live P2P settlement fails.

**Acceptance.** Give each fixture one compatible table definition. Run the mirror suite 9/9 and TSD suite 48/48 on fresh databases, then repeat in reverse order. Include these results in the next handoff and keep USDC mirror payout off pending that evidence.

### SEEDS-015 · High · Open · Reset email can tell unaffected members their PIN was wiped

[Audience](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/approval-pin/team-reset.server.ts#L10-L44) · [Notice text](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/approval-pin/team-reset.ts#L35-L49) · [Draft button](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/components/admin/PinResetPanel.tsx#L44-L51) · [Campaign creation](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/email-admin.server.ts#L131-L145)

The send audience combines all current PIN holders with every historical team reset. It has no current batch boundary. The draft says the PIN was wiped during the move. In a synthetic test the recipient helper returned an active holder before any reset. In a second test it returned the current reset member, a member from an earlier reset and an unrelated new holder. Campaign creation recomputes the audience. Following the proposed button order alone cannot ensure preview and send refer to the same members.

A member could receive an inaccurate account notice and unnecessarily relink a wallet. The operator also cannot infer successful delivery from a reset count. The claimed 26 members, reason for the server issue and actual mail delivery remain unverified.

**Acceptance.** Tie the notice to an identified, completed reset batch. Preview and send the same eligible recipient set. Distinguish affected, reachable, excluded and delivery counts. Test a first send, a repeat, a historical reset, a new holder, a member who has already set a replacement and an unreachable member. Verify wording and the archive in a mail sandbox. Confirm the cause and omit unverified performance claims before sending.

### SEEDS-016 · Medium · Open · The Paths page promises a site-wide update it does not verify

[Page description](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/routes/_authenticated/admin.markets_.paths.tsx#L37-L52) · [Save handler](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/routes/_authenticated/admin.markets_.paths.tsx#L93-L112) · [Root loader](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/routes/__root.tsx#L151-L176) · [Server refresh](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/paths/paths.server.ts#L9-L37)

The five-second interval applies to server reads on requests. The browser receives its state through the root loader. Saving invalidates the admin query only. An already-open form has no corresponding five-second refresh in this flow. Failed server reads keep the previous snapshot. An operator cannot use the saved label as proof that every open screen reflects the change. This is a display and operational verification finding. I did not test a live transaction.

**Acceptance.** Distinguish saved state, server refresh and browser refresh in the UI. In staging, keep a member form open during an admin change. Verify both directions, a refresh failure, recovery and the effect on an already-running workflow. Either demonstrate the advertised bound or tell the operator exactly when a reload is required.

## Re-review of all 13 previous findings

Six closed at the implementation level, five partial and two open. Closure covers the cited behavior only. Staging checks below remain outstanding.

| ID | Severity · Status | Independent assessment and remaining criteria |
|---|---|---|
| SEEDS-001 | Medium · Partial | [Whole-unit delta](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/activity/deposit-rules.ts#L222) is [used by the watcher](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/alerts.server.ts#L350). Boundary tests passed. Verify both real notification paths in staging for exact, below, above and unchanged balances with no duplicate delivery. |
| SEEDS-002 | High · Closed | [Separate group controls](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/routes/_authenticated/admin.ai.tsx#L136-L151) and the [stop-all patch](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/ai/access.ts#L13-L25) now match. The [save](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/ai/ai.functions.ts#L445-L452) reads stored flags back. Group, stop and tile tests passed. No production setting was changed. |
| SEEDS-003 | High for lending · Open | [Lending is closed](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/loans/rules.ts#L16). The age and observation-span issue remains. Keep it closed until the owner approves both limits and outage, stale-source and recovery tests pass. |
| SEEDS-004 | Medium · Partial | [Ticker](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/api/v1.server.ts#L157-L181) now shares one [day reader](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/market.server.ts#L166-L181). Original 501-trade case passed. Moving pages still double-count and the collector silently truncates. Require the repeatable results below or an explicit unavailable state. |
| SEEDS-005 | Medium · Partial | [Depth reader](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/market.server.ts#L53-L75) honors the requested level count, but reads only one raw order response. Verify both sides and best prices past the database row cap before slicing. |
| SEEDS-006 | Medium · Closed | [Pair-aware formatting](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/chains.ts#L523) reaches [Activity and cancellation](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/routes/_authenticated/activity.tsx#L312-L321), history and admin views. Regression tests distinguish 0.000012 and 0.000013. |
| SEEDS-007 | Medium · Partial | [Independent totals](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/admin.functions.ts#L115-L126) remove the 500-row limit but inherit the [collector ceiling](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/market-stats.ts#L59-L78). Verify exact all-time totals above 200,000 rows or show unavailable. |
| SEEDS-008 | Medium · Closed | [Migration 0285](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/drizzle/migrations/0285_plan_periods_utc_calendar.sql#L6-L7) pins both functions to UTC. All 29 database tests passed including month boundaries and time zones. Confirm migration installation on the release target. |
| SEEDS-009 | Medium · Closed | [TSD regression suite](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/xchain/tsd-database-races.test.ts#L82-L92) passed 48/48 three times, including a fresh rebuild. Track the separate mirror regression as SEEDS-014. |
| SEEDS-010 | Medium · Closed | [Clipboard helper](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/clipboard.ts#L9-L18) awaits completion and handles refusal. [Memo control](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/routes/_authenticated/p2p.trade.$id.tsx#L177) has an accessible name. Helper tests passed. |
| SEEDS-011 | Medium · Closed | [Main view](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/components/home/StudioHome.tsx#L144) and [alternate view](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/routes/home2.tsx#L95-L96) derive the unit label from the selected pair. Label and formatting tests passed. |
| SEEDS-012 | Low · Partial | [README](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/README.md#L69-L98) now describes switches and refers to current handoffs. The [spot summary](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/README.md#L40) still fixes market status in prose. Reconcile that summary and withdrawal availability with dated deployed settings. |
| SEEDS-013 | Low · Open | [Lint](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/eslint.config.js#L1-L25) baseline work was deferred. Record formatting separately and demonstrate no new diagnostics against the agreed baseline. |

## Independent market checks

I ran the actual TypeScript builders against an in-memory data provider. These controlled examples demonstrate behavior under the stated inputs. They do not measure traffic or server settings in production.

| Fixture | Observed | Acceptance |
|---|---|---|
| 501 one-unit trades, oldest price 2, others 1 | Correct count 501, base 501, quote 502, high 2, change −50% | Retain this regression case. |
| 1,001 trades at the cutoff snapshot, then a newer trade inserted before the second page | Count 1,002 for the original close time. Offset paging repeated a row. The reader sets the lower bound alone. | Keep the window fixed and each eligible row unique across pages. Compare with a database snapshot while writes continue. |
| 200,001 records passed through the shared collector | 200,000 returned as a successful result. This matters particularly for lifetime admin totals. | Aggregate the full result, or distinguish truncation from completion. Test 199,999, 200,000 and 200,001. |
| 101 bids, limit 100 | Correctly returned 100 bids. | Retain terminal and REST depth tests. |
| 600 asks followed by 600 bids, one level per order, provider capped at 1,000 raw rows | 600 asks and 400 bids. Best bid was 1.999 instead of 2.199. | Return all 600 on each side when requesting 1,000 and the correct best prices even when requesting only a few. Aggregate all orders at each level before limiting. |

## Evidence, scope and release sequence

**Developer evidence.** The handoff reports 2,958 passes, 208 skips and no failures under Bun 1.4.4, plus a development build. The default result did not exercise the mirror database fixture. I did not independently repeat the entire 3,166-case run.

**Independent evidence.** Bun 1.5.0 with frozen dependencies and lifecycle scripts ignored. TypeScript no-emit and the production build exited 0. The changed non-database test selection passed 553/553 in 36 files. In separate local PostgreSQL 18.7 runs, 162 distinct database cases passed across 12 suites, excluding repeats. The mirror fixture failed before its nine tests. Additional suites in the developer’s skipped set remain unverified. Results from separate runs should not be presented as one green suite.

**Paths and release choices.** The [registry](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/paths/registry.ts) has 21 paths, with four off, 13 early access and four open by default. Two have no early-access stage. The [Trading tab](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/components/admin/TradeTabs.tsx#L3-L8) and generated route exist. These defaults cannot establish parity with the live database. Separately, [swap caps](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/xchain/send-rules.ts#L35-L47) and [member withdrawal dollar limits](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/withdraw-limits.ts#L172-L185) are switched off in code. That policy change is effective on deployment even with no Paths edits. The ordinary tier defaults are 48 hours then 24 hours. The existing [early-access and admin policy](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/lib/withdraw-limits.server.ts#L55) is different. Confirm the intended policy by audience. No hold change is recommended in this review.

1. **Before merge**, resolve SEEDS-014 through 016 and the market completeness findings. Obtain the owner's decision on the separate amount-limit changes and [Terms date and section 2.4](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/src/routes/terms.tsx#L65-L129). Keep lending closed. Submit a replacement implementation SHA and handoff with results by ID.
2. **Before release**, demonstrate on a disposable staging copy that the actual migration runner processes [0284, 0285 and 0286](https://github.com/blockchainmint1/seeds/blob/8623ff6e12ba01292ffea983cbf9e97a5ec58517/drizzle/migrations/meta/_journal.json#L1993-L2014) in order. The 287-entry journal contains all three in increasing order. I verified 0285 in its billing fixture. I did not verify the self-hosted deployment runner, apply 0284 or 0286 to production, or establish production readiness. Verify recovery procedures and configuration readiness without disclosing values.
3. **In staging**, inspect the signed-in Paths page, PIN panel, email preview and archive, withdrawal notices, homepage, floating buttons and Terms on desktop and mobile. Verify saved defaults against an owner-approved baseline, scheduled refresh, existing orders and in-progress swaps. Test non-staged paths only in an isolated environment. Do not make a public market available just to test it.
4. **After re-review and owner authorization**, verify the approved release and effective settings before any separate reset decision. Reconcile affected accounts and mail eligibility, test a sandbox notice and verify the archive before any live communication. No merge, deployment, PIN reset, outbound email, funded transaction or switch change was performed.
