# Auditor note — one-tap THORChain/Maya coin → TXC/ISK/ZCU (Dec 3 2026)

Scope: lets an existing one-tap wrapped-coin swap (wrapped_chains) start with a THORChain/Maya hop, coin → ETH, paid into the member's own EVM pocket. Also: "what to do" messages for pairs with no route, and the My swaps step marker for stopped swaps.

## Flow (one Telegram tap / PIN, purpose wrapped_chain)
1. Request: server quote (best of THORChain/Maya coin→ETH, then ETH less 1.5× pool+unwrap gas → Uniswap wrapped coin) must be ≤1% worse than shown; fresh input USD value (fails closed, $10 Ethereum minimum); set-asides for the coin checked; lanes = wrapped lanes + ETH + the coin; reserve_wrapped_chain stores pre_coin/pre_protocol (immutable), token_in forced to ETH (CHECK).
2. Approved: ETH baseline noted once (guard: only while approved and before pre_send_id). Coin → ETH via sendSwapFromPocket as a leg (routeId = chain id). swap_send_parent_live admits it only while approved, baseline set, pre_send_id null, leg1_amount null. A send tagged with this chain since step_at is adopted, never re-sent.
3. Status "pre": waits for the send. Refund/failure → failed. Done → hand on min(reported OUT payout, balance − baseline) less pool+unwrap gas (ethToHandOn, tested). A fresh Uniswap quote for that amount must clear min_out (retries 30 min), else kept_mid with ETH in the pocket. leg1_amount is written once.
4. Back to approved → step 1 pool swap ETH → wrapped coin. dex_swaps_guard now requires amount_in = COALESCE(leg1_amount, amount_in) and, for first-hop chains, leg1_amount set. Then the unchanged unwrap.

## Notes for review
- shownOut for the first hop is a fresh quote at send time (tolerance 2%). The binding protection is the min_out check before step 1 and after it.
- The ETH preflight against the member's own ETH is skipped for first-hop chains: gas comes out of the arrived ETH.
- Testers only (WRAPPED_CHAIN_TESTERS_ONLY). Not tested with real coins yet.

Migration: drizzle/migrations/0144_wrapped_chain_first_hop.sql. Tests: plan.test.ts (BTC/DASH/LTC → TXC, ZCU; messages), wrapped-route, swap lanes, hype-chain rules — 103 pass; typecheck clean.
