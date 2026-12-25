# SEEDS deposit alert cutoff

**Changes requested** for [main at e51ec1b30d0d0d090f84916106a2627584a08f99](https://github.com/blockchainmint1/seeds/commit/e51ec1b30d0d0d090f84916106a2627584a08f99).

[Compare with parent 9502477415f801bd8ab399ad1e00b254ea7ae1fe](https://github.com/blockchainmint1/seeds/compare/9502477415f801bd8ab399ad1e00b254ea7ae1fe...e51ec1b30d0d0d090f84916106a2627584a08f99)

## SEEDS-001 · Medium · Open — Exact ten-cent increases can go unannounced

[Balance watcher](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/alerts.server.ts#L338-L355) records the new balance before passing the floating-point difference to [quietDepositDust](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/activity/deposit-rules.ts#L214-L226). An otherwise eligible increase from 10.00 to 10.10 produces 0.09999999999999964. The helper classified that increase as quiet in a local Bun check. A direct 0.10 receipt returned false for quiet. The watcher has already advanced its baseline, so an unchanged next reading will not trigger the missed alert. This affects notification behavior. The diff leaves balance accounting and history unchanged.

**Acceptance criteria** — Compare balances at the asset’s supported decimal precision. Exercise the watcher’s subtraction and decision together for USDC, USDT and TSD. An eligible 10.00 → 10.10 increase must produce one alert, then none on an unchanged reading. A rise one supported unit below the threshold must advance the baseline silently. A rise one unit above must alert. Retain direct receipt, mixed batch and native coin coverage.

## Scope and evidence

[Roadmap lines 1–5](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/roadmap.md#L1-L5) specify suppression below 0.10 for both paths and report 21 passing checks and a clean build. No separate handoff was supplied or found under docs/handoffs. No previous reporting branch or inherited audit index was present.

I compared all three changed files against the parent. Only the roadmap, threshold and [receipt tests](https://github.com/blockchainmint1/seeds/blob/e51ec1b30d0d0d090f84916106a2627584a08f99/src/lib/activity/deposit-rules.test.ts#L108-L114) changed. No package, lockfile, schema or migration changes. Both paths use the same helper, but the tests pass the amount directly. I reran `bun test ./src/lib/activity/deposit-rules.test.ts` with Bun 1.5.0. All 21 passed with 58 assertions. The separate arithmetic check above exercised the actual helper with synthetic balances.

The earlier full run on this SHA recorded 2,880 passes, 165 skips and zero failures. Skipped integration checks remain unverified. The preliminary repository-wide README observations remain open outside this change. I did not independently verify the build, live delivery or production settings.

## Release order

Hold this change pending SEEDS-001. Submit the correction and regression tests at a new SHA for review. Verify both alert paths in staging, record the build result and account for relevant skipped checks before the owner decides on release. No deployment was performed.
