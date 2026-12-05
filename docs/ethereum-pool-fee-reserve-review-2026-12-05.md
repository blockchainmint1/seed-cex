# Auditor note — realistic Ethereum fee reserve for pool swaps (2026-12-05)

Owner request: stop demanding a worst-case ETH reserve; let steps refuse if ETH really runs short.

Changes (src/lib/dex only):
- `settleFees` (swap-rules.ts): Ethereum maxFeePerGas = 1.25 × base + tip (was 2 × base + tip). eth_gasPrice floor and tip floor kept. Other networks unchanged. Effect: a send can wait in the mempool if base fee rises >25%; it is never re-signed (existing txid-before-broadcast rule).
- `sendFeeWei(gasLimit, maxFee)` new: exact network balance requirement, used for the per-step checks in `advance` (approval step now checks approval gas only; swap step checks est×1.3 × maxFee, no extra 130%).
- Request-time check (`requestDexSwap`): only the first send (approval, or the swap if no approval) — except wrapped-chain children, which keep the full-route budget incl. unwrap gas (WR3 unchanged; its tests unchanged).
- `feeNeedWei` and HEADROOM_PCT unchanged (still used by wrapped-route preflight).

Risk accepted by owner: a later step (swap after approval, or USDC→TSD bridge transfer) may stop for lack of ETH; coins stay in the member's own pocket (failed / kept_usdc), at most an approval fee spent. No change to quotes, minimums, approvals, Telegram tap, caps, recipient, test runs.

Tests: swap-rules.test.ts new case; full suite 2,136 pass, 6 skip, 0 fail. No live swap run.
