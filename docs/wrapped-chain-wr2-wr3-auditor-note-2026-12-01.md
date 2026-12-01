# Seeds — approved WR2 / WR3 follow-ups

Date: 2026-12-01

Baseline: `48d1a63` (one read-only wZCU connection-check adjustment after the independently reviewed `219f45d`). The final handoff copy includes the new commit ID.

## Scope and authorization

Bobby explicitly selected “Make those two fixes” after the December 1 audit review. Only WR2 (duplicate first steps) and WR3 (ETH preflight) are changed. WR1 response signing/pinned bridge deposit addresses require separate bridge coordination and are not implemented. No new amount caps, approval methods, routes, bridge orders, real sends or production publication.

## WR2 — database-enforced single first step

- `0136_wrapped_chain_unique_first_step.sql` adds the partial unique index `dex_swaps_wrapped_chain_unique` on `public.dex_swaps(wrapped_chain_id)` where the parent ID is not null.
- Checked for existing duplicate parent IDs before applying: none. Verified the index exists in the connected database after the migration.
- Index covers all child statuses, including cancelled/failed/done. A retry cannot attach or approve a second child after the first terminates. Ordinary unlinked swaps and different parents remain allowed.
- The existing application creates an awaiting-approval child and then attaches its parent while approving it. The unique index therefore rejects a duplicate at that update; the existing failure handler cancels the unlinked child. The parent orchestrator then adopts the existing linked child. No reservation function or guard is rewritten.
- Existing owner reads, server-only writes, ten top-level swap ceiling, own-pocket, approval-binding, and recorded-before-broadcast controls are unchanged.
- This index is already applied to the shared database; application changes remain unpublished.

## WR3 — full-route ETH preflight

- `wrappedBuyGasUnits(kind, hops)` budgets the quoted pool swap with approval plus allowance reset, and `WRAPPED_UNWRAP_GAS_UNITS = 78,000`: the auditor's approximate 65,000-unit ERC-20 transfer budget with the sender's existing 20% gas-limit margin.
- At request time, before `reserve_wrapped_chain` or any Telegram request, `requestWrappedBuy` reads current Ethereum fee suggestions and the pocket's ETH balance using the existing live DEX readers. Unreadable fees/balance refuse; an insufficient balance reports the shortfall and says the final wTXC transfer is included.
- Existing Ethereum `feeNeedWei` adds 30% headroom to the combined budget. A one-hop v3 route budgets 498,000 gas; at a max fee of 1 gwei it requires 0.0006474 ETH. This is an illustrative test calculation, not a fixed live fee.
- When the approved child starts, its existing live DEX fee check includes another 78,000 gas for unwrap, using the current route, allowance, ETH balance and fees. Ordinary DEX swaps are unaffected.
- The actual final transfer still uses the existing withdrawal sender's live estimation, fee cap, nonce lock, balance check and recorded-before-broadcast callback. Nothing changes its signing or sending.
- Preflight is not an ETH reservation or a guarantee: prices can rise, routes can change, or ETH can be spent elsewhere later. A later shortfall still stops safely with the intermediate coins in the member's pocket. The fixed transfer budget is an estimate, not on-chain simulation of tokens the pocket has not received yet.

## Verification

- Complete Bun suite: **1,900 passed, 5 skipped, 0 failed**, 1,905 tests across 162 files. The five skipped tests are existing advertiser access integration checks; the new database and request tests ran, not skipped.
- `chain-rules.test.ts`: concrete 78,000/498,000/548,000 gas calculations, exact fee threshold, one-wei shortfall, and the case where ETH covers the pool alone but not the final send.
- `chain-request.test.ts`: isolated mocked full `requestWrappedBuy` with 20 TSD, 200 shown TXC and 1% protection. Insufficient ETH and an unreadable balance both refuse before swap reservation or approval. No network traffic or real keys used; mocks run in a separate process so other tests are unaffected.
- `chain-database.test.ts`: actual connected database transaction creates only cancelled test rows, verifies a second same-parent child is rejected by the exact new index, verifies different parents and multiple null-parent swaps are allowed, and rolls everything back. Real transaction IDs and approval/route IDs are cleared from the template. No persistent test rows or money movement.
- Preview build log: latest entry `build OK`. `git diff --check` clean.
- Index existence and no-duplicate queries verified separately. No funded UI swap was run in this task; the owner's first TSD → TXC funded test and bridge burn verification remain outstanding.

## Review and rollout

1. Independently review this commit, including its database index and both preflight call sites.
2. Confirm the shared-database index is compatible with the audited baseline (it restricts duplicate linked children only).
3. After independent clearance and publication approval, deploy application changes to testers.
4. Owner runs a small funded TSD → TXC swap using the normal approval, and bridge operators verify the returned wTXC destruction after six TXC confirmations.
5. Coordinate WR1 separately; no bridge-signed responses or new per-swap ceiling were silently introduced.