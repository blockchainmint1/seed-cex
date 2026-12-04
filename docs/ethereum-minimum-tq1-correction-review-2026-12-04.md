# TQ1 — Ethereum-minimum test and guidance correction

## Approved scope
Bobby approved correcting the stale Across preview test and matching guidance, then running the full suite without changing swap behavior.

Rule: a new swap using Ethereum checks at least $3 of input coin value, not the member's ETH gas balance. The existing direct-pool missing-dollar-value opt-in is unchanged.

## Changes
- `src/lib/across/rules.test.ts`: rename the test to $3; verify a server preview rejects $2.99 and accepts exactly $3 (including returned inputUsd).
- `src/lib/across/AGENTS.md`: replace stale $10 swap-minimum guidance with the shared $3 rule.
- Roadmap records the audit clearance for b0ef1d5, this correction and remaining retests.

No runtime source, grants, settings, provider fixtures outside this requested threshold test, records, approvals, sends, or settled payments changed. MD1 ($0 recorded for unpriced tester swaps) remains informational and unchanged; non-testers still cannot bypass valuation needed for limits.

## Other rule locations read
All below were checked by reading current code, not by funded transactions:

| Location | Existing rule compliance |
| --- | --- |
| `src/lib/swap/minimum.ts` | Shared constant is 3; messages say $3; known low/invalid values refused. |
| `src/routes/swap.tsx` | Quote result checks shared guard and displays shared minimum. |
| `src/lib/across/quote.server.ts` | Preview checks shared guard on returned inputUsd; corrected test exercises this function. |
| `src/lib/dex/swap.server.ts` | Direct pools enforce shared minimum before balance/fee/reservation work; authorized wrapped children do not reapply whole-swap minimum. |
| `src/lib/relay/relay.server.ts` | Fresh quote input value passes shared guard; separate provider minimum remains intact. |
| `src/lib/two-step/two-step.server.ts` | Fresh whole-route quote checks shared guard when route uses Ethereum. |
| `src/lib/wrapped-route/chain.server.ts` | Fresh whole-route input value checks shared guard. |
| `src/lib/hype-chain/hype-chain.server.ts` | Fresh whole-route input value checks shared guard. |
| `src/lib/xchain/send.server.ts` | Fresh route input checks shared guard for Ethereum on either side; authorized internal legs excluded. |
| `src/lib/xchain/tsd-route.server.ts` | Top-level quote checks shared guard; approved parent child steps excluded. |

Search of database migrations, public API routes, settlement workers and scripts found no separate Ethereum swap-minimum literal/enforcer. This is a search result, not a claim that every database function or background worker was individually read. Already-approved child steps and already-settled records intentionally remain untouched. ETH funding recommendations of $10 on Ethereum are gas preparation, not swap minimums, and remain unchanged.

## Validation
- Reproduced pre-fix failure: Across suite seven passed, one failed because $9.99 correctly passed the $3 rule.
- After correction, full `bun test`: **2,132 passed, six skipped, zero failed**; 2,138 tests across 203 files; 11,526 assertions. Six skipped tests require privileged database test access (existing advertiser tests).
- No manual build/typecheck run; latest available preview signal reports build OK. No browser check needed for a test/documentation-only change.
- No live quote/provider call, wallet scan, approval, message or coin movement initiated by this correction; quote test uses injected synthetic provider responses.

## Publication and retests
Auditor cleared b0ef1d5 on security grounds, conditional on correcting TQ1. Hand this correction back for confirmation before publication; no publication was performed. Funded missing-valuation approval-to-receipt and insufficient-fee retests remain outstanding. Newer UI commits need their own audit clearance.

Latest correction commit ID is included in the delivered copy of this handoff.