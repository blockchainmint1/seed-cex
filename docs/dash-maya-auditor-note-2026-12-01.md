# Auditor note — DASH sends, withdrawals, deposits and Maya swaps (Dec 1 2026)

## What changed
- `src/lib/pockets/utxo-sign.server.ts`: new family `DASH` (P2PKH version 76, P2SH 16, dust 546 duffs, legacy SIGHASH_ALL like DOGE, tx version 1). Hard fee ceiling `DASH_MAX_FEE_DUFFS = 100_000` (0.001 DASH) checked before signing — legacy digest doesn't commit to input amounts.
- `src/lib/xchain/send-io.server.ts`: Blockbook (NowNodes dashbook) UTXOs, fee rate (1–50 duff/B, fallback 10), broadcast, tx read for DASH.
- `src/lib/xchain/send-rules.ts`: `DASH.DASH` → DASH pocket, kind `dash`; added to `MAYA_SEND_ASSETS`. THORChain has no DASH pool, so sends go into Maya only. Live Maya inbound (DASH vault `XoMukgFZVf2TnBvhhgWWg1eJJUdfHLWEpC`, dust 10,000) and quote notes ("vault, change, OP_RETURN ≤80 bytes") checked Dec 1 2026. All existing checks (memoSafe, limitOk, 2-independent-server vault, re-quote ≤1% worse, reserve_swap_send caps, pilot = testers only, Telegram tap) unchanged.
- `src/lib/xchain/send.server.ts`, `src/lib/withdraw/send.server.ts`, `src/lib/withdraw/catalog.ts`: DASH swap sends and withdrawals through the same paths as DOGE/BCH (withPocketKey ownership check, txid recorded before broadcast, Blockbook confirmations).
- `src/lib/pockets/coins.ts`: DASH `signing: "ready"`; `src/lib/account/deposit-options.ts`: DASH deposits open (coins can leave via Seeds withdrawal or Maya swap); `swap-link.ts` maps DASH.
- Tests: `src/lib/pockets/dash-send.test.ts` (address decoding, output order, fee cap refusal, Maya-only routing); updated `send-rules.test.ts`.

## Checks
- `bun test src/lib`: 1,894 passed, 6 skipped, 0 failed. Typecheck clean.
- No funded DASH send has been made yet. First real test: small deposit, a small Maya swap, a small withdrawal.

## Open for auditor
- Fee ceiling 0.001 DASH is agent-chosen.
- Pocket addresses were already derived (m/44'/5'/1106'/0/0) and tested before this change.
