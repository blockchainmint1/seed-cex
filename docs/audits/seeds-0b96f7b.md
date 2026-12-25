# SEEDS launch review · Round 3

**Changes requested.** Hold the merge pending reliable recovery from a partially written email campaign. The previously reported PIN audience pagination cases now pass. The new issue concerns how a send recovers when a later database write fails. I also recommend correcting the Bitcoin test instructions before operators use the new early-access stage.

| Reference | Verified revision |
|---|---|
| Implementation | [0b96f7b086e91ba9b33aebea3350c8db64e2f821](https://github.com/blockchainmint1/seeds/commit/0b96f7b086e91ba9b33aebea3350c8db64e2f821) on `claude/launch-dec25` |
| Handoff | [241e007b1c418c3084833dd07c7db0aa975fb387](https://github.com/blockchainmint1/seeds/blob/241e007b1c418c3084833dd07c7db0aa975fb387/docs/handoffs/2026-12-25-launch-audit-round-3.md) adds only the handoff |
| Base and merge base | [main 9a4078ba02bc4d633ecf8261fa904a21a4de8f3f](https://github.com/blockchainmint1/seeds/commit/9a4078ba02bc4d633ecf8261fa904a21a4de8f3f) · [Full comparison](https://github.com/blockchainmint1/seeds/compare/9a4078ba02bc4d633ecf8261fa904a21a4de8f3f...0b96f7b086e91ba9b33aebea3350c8db64e2f821) |
| Previous implementation | [511011d611e896073c8204f86f146e6aab5ec781](https://github.com/blockchainmint1/seeds/commit/511011d611e896073c8204f86f146e6aab5ec781) · [Incremental comparison](https://github.com/blockchainmint1/seeds/compare/511011d611e896073c8204f86f146e6aab5ec781...0b96f7b086e91ba9b33aebea3350c8db64e2f821) · [Round 2](seeds-511011d.md) |
| Scope | 224 paths against main. The incremental diff includes 36 implementation files plus the preceding handoff. No new migrations or package changes in this round. |

The verdict applies only to the implementation SHA. The review covered the incremental change, the relevant prior findings and supporting tests. No application branch was modified.

## SEEDS-017 · Medium · Open · A failed campaign write leaves the earlier recipients waiting

[Campaign creation](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/email-admin.server.ts#L158-L180) · [Notice exclusions](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/approval-pin/team-reset.ts#L64-L68) · [Send loop](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/routes/_authenticated/admin.communication.email.tsx#L135-L153) · [Archive screen](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/routes/_authenticated/admin.communication.email.tsx#L248-L272)

The handoff describes cancellation when the saved line count differs. That check runs only after every insert succeeds. The writer splits the list into groups of 500. An insert error at line 167 exits before the count and cancellation logic. The page starts delivery only after campaign creation returns successfully. The next notice excludes queued recipients as already notified. The archive displays their status, but I found no resume action in that view.

**Independent reproduction.** I ran the actual notice and campaign functions with 501 synthetic recipients, an in-memory data client and a disabled mail sender. The second insert returned a simulated database error. No messages were sent.

| Observation | Result |
|---|---:|
| Initially eligible | 501 |
| First campaign still queued after error | 500 |
| Eligible at the next preview | 1 |
| Messages in the retry campaign | 1 |
| First campaign still queued after retry | 500 |

The affected members can miss the notice even when the operator retries. This case needs more than one write group. It does not show that a 26-person campaign would hit this particular failure.

**Acceptance criteria.** Make campaign preparation atomic, or give an interrupted campaign an explicit recovery state. After a failed intermediate write, either cancel the incomplete queue and restore eligibility, or resume and verify the original complete list before sending. Ensure the same person cannot receive two copies during recovery. Test 500, 501 and 1,001 recipients, failure of a later insert, an interrupted save and a retry. The archive must reconcile all eligible members with no stranded waiting rows. Keep the existing [count-mismatch case](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/approval-pin/team-reset-readers.test.ts#L126-L135).

## SEEDS-018 · Medium · Open · Bitcoin test instructions overstate who can match

[Paths instructions](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/paths/registry.ts#L180-L186) · [Candidate selection](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/order-book.server.ts#L16-L32) · [Order matching](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/trading.server.ts#L60-L76) · [First payment](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/pocket-send/trade.server.ts#L105-L116)

The Paths page says early-access accounts can only match each other. The developer handoff explicitly notes a transition exception. When the book moves from public to early access, existing orders from other members remain. The matcher reads resting orders before the two-party payment check. An old order can be selected and the trade refused before its first payment. This can make a displayed offer appear executable during a test when it cannot settle. This finding is based on source review and the handoff. I did not observe a live match or loss of funds.

**Acceptance criteria.** Align the test instructions with actual transition behavior. Demonstrate a public resting order, a switch to early access, and a new eligible order at the same price. Show how the old order is handled and how the operator identifies an executable test book. If the product promises only early-access matches, apply that policy before matching. Verify that a trade with a first payment already recorded can finish. Repeat for a member leaving early access with an outstanding order.

## Prior findings and release conditions

### SEEDS-015 · High · Partial · Original pagination defects corrected

The [notice reader](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/approval-pin/team-reset.server.ts#L42-L105) collects every member page, checks an independent count and queries replacements in member groups. The [common reader](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/market-stats.ts#L76-L103) now stops on an empty response, so a short page alone cannot signal completion. I independently replayed these cases using the repository's synthetic data provider.

| Case | Result |
|---|---|
| 26 affected, one replacement after 1,000 unrelated holders | 25 eligible, one excluded |
| Same case with a seven-row response cap | 25 eligible, one excluded |
| 1,001 affected, all eligible | 1,001 counted and eligible |

All three passed. The changed suite also covers count mismatch, history beyond page one, changed eligibility and retry following a failed delivery. Verify the final preview, send and archive in a mail sandbox before live use. SEEDS-017 tracks the separate partial-write behavior.

| Previous finding | Disposition | Reason and remaining check |
|---|---|---|
| SEEDS-001 | Partial | [Deposit watcher](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/alerts.server.ts#L350) unchanged. Demonstrate both notification paths at the ten-cent boundary, including repeats, in staging. |
| SEEDS-003 | Open · High for lending | [Lending is still off](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/loans/rules.ts#L16). Keep it closed until the owner sets the maximum price age and observation span and outage tests pass. |
| SEEDS-004, 005, 007 | Closed | Market reader regressions passed. A failed book read now sets [unavailable](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/market.server.ts#L89-L96) and the [terminal](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/components/trade/TradeTerminal.tsx#L697-L701) displays a loading problem. The admin totals suite passed in both orders. |
| SEEDS-013 | Partial · Low | The developer reported 36 non-formatting diagnostics on each side. My ESLint 9.39.4 comparison found 36 on main and 37 here. One new `no-useless-escape` occurs in [the notice test](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/approval-pin/team-reset-readers.test.ts#L130). Correct it and document the formatting baseline. |
| SEEDS-016 | Partial | [Browser refresh](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/routes/__root.tsx#L175-L200) still needs signed-in staging evidence for an open tab, switching both ways, returning to the tab and recovering after a failed refresh. |
| SEEDS-002, 006, 008–012, 014 | Closed · Retained | [Previous dispositions](seeds-511011d.md) retained. Billing, TSD and P2P mirror database suites passed again. No new evidence changed the other prior closures. |

## Early access and transactions in progress

- **BTC/TSD.** [Starts off](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/paths/registry.ts#L180-L186) with a tester stage. The [payment rule](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/chains.ts#L315-L331) distinguishes the first payment from completion. Confirm both payment states in staging, including SEEDS-018.
- **P2P USDC.** [Starts off](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/paths/registry.ts#L196-L202) with a tester stage. The new-trade flow checks [both participants](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/p2p.functions.ts#L566-L571) and [the listing's selected payout](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/p2p-mirror.ts#L67-L73). Existing trades no longer depend on the opening switch at release or retry. The [bridge pause](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/src/lib/p2p-mirror.server.ts#L48-L68) remains separate. An already-paid buyer may still have to wait for the bridge or use the dispute process. Verify paid, unpaid, disputed, refunded and resumed cases with controlled accounts.
- **Evidence boundary.** Some checks assert source text and pure decisions. They do not prove end-to-end settlement. The handoff's statement about historical production availability was not independently verified. Neither stage should be made public to conduct its first test.

## Independent verification

| Check | Result |
|---|---|
| Frozen dependencies, TypeScript no-emit, production build | Passed on an archive of the reviewed SHA with Bun 1.5.0 and install scripts disabled |
| Changed test files | 116 passed in nine files, zero failures |
| PostgreSQL 18.7, [database runner](https://github.com/blockchainmint1/seeds/blob/0b96f7b086e91ba9b33aebea3350c8db64e2f821/scripts/run-database-suites.sh) | All 15 suites passed in each order. 183 cases per order with no failures or skips. The reverse run repeats the same cases. |
| Non-formatting lint | 209 changed TS/TSX paths. Main had 16 errors and 20 warnings in 182 existing files. The implementation had 17 errors and 20 warnings in 207 existing files. |

The handoff reports 3,031 passing and 224 skipped in the default suite. I reran the changed tests and the database suites separately. I did not reproduce the entire default run or reconcile every skip. No live email, PIN reset, switch change, signed-in browser test, deployment, production database operation or funded trade was performed.

## Release order

1. Correct SEEDS-017, resolve the SEEDS-018 transition and operator instructions, and remove the new lint diagnostic. Return a new implementation SHA, regression results and a response by finding ID.
2. Check the target's migration ledger and rehearse 0284–0287 with the actual migration runner. These migrations are unchanged since round 2. Confirm which 0284 version each target received before relying on its reset batch tables.
3. Resolve the owner's outstanding choices on dollar limits, Terms section 2.4 and its date, and the unmeasured speed claim in the notice. Rehearse email delivery and archive reconciliation in a sandbox, then verify deposit alerts and open-page refresh in staging.
4. Verify both stages with two controlled accounts and representative pending work. Keep lending closed. The owner decides on release, reset and live communications separately after re-review.

[Audit index](README.md) · [Round 2](seeds-511011d.md) · [Round 1](seeds-8623ff6.md)
