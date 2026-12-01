# Seeds — one-tap TSD → ISK / ZCU via wISK / wZCU (extends the audited TSD → TXC wrapped chain)

Migration: 0140_wrapped_chain_isk_zcu.sql (wrapped_chains.coin may be TXC/ISK/ZCU; txc_address = native payout address).

- Same orchestrator (chain.server.ts), same guards (re-quote ≤1%, $10 Ethereum minimum, free TSD, lanes, reserve_wrapped_chain, one approval, adopted step 1, one bridge order per swap via bridgeRef, order recorded before send, send hash recorded before broadcast, never re-sent).
- Per-coin config WRAPPED_NATIVES: wTXC 8 dec / wISK 8 dec (bridge min 10 ISK) / wZCU 18 dec; payout pocket TXC / ISK / EVM (ZCU uses the EVM key on the ZeroChill network).
- 8-decimal bridge settlement: bridgeUnitsFor floors token units to 8 decimals; the Ethereum send is exactly tokenUnitsFor(that); expectedOut must equal it (0%). Sub-1e-8 wZCU dust stays in the member's pocket.
- Bridge secret per coin from BRIDGES (WISK_SECRET / WZCU_SECRET), ISK uses its own timestamp.rawBody signer.
- wZCU on_hold / refunding → wait with a note, never re-send. failed/refunded → stop + alert.
- **ISK and ZCU are switched off** (live=false): planSwap and requestWrappedBuy refuse them. Enabling = flip one flag after the wISK reserve/refund fixes and wZCU unlimited mode are audited and published.
- Tests: wrapped-route + swap suites 93+ pass; typecheck clean.
