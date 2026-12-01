# Seeds Ethereum swap minimum — auditor handoff

Date: December 1, 2026

## Requested business rule

Bobby: swaps using Ethereum must have at least **$10 input value**. Ten wTXC worth less than $10 must not go through. This is a dollar threshold, not a ten-coin threshold; exactly $10 passes this rule (other eligibility, fees, provider minimums and price protection may still refuse). Applies to admins/testers too. No fee is added.

## Changes

- `src/lib/swap/minimum.ts` defines the input-value guard and Ethereum route classification. Missing, non-positive and non-finite values fail closed for Ethereum. Other networks do not inherit the rule simply because they use ETH as gas.
- Every new whole-swap request checks server-computed value before reservation or approval: `dex/swap.server.ts`, `xchain/send.server.ts`, `xchain/tsd-route.server.ts`, `two-step/two-step.server.ts`, `relay/relay.server.ts`, `hype-chain/hype-chain.server.ts`, `wrapped-route/chain.server.ts`.
- Covers Ethereum-origin **or Ethereum-destination** THORChain/Maya swaps; Ethereum pools (including wTXC/wISK/wZCU); TSD paths through Ethereum USDC; Relay ETH↔HYPE and ETH→TON; multi-step paths that pass through Ethereum, including TON USDT chains and TSD→TXC via Uniswap/unwrap.
- Non-Ethereum pool swaps, BNB-only/Base-only routes, BTC→LTC, TON-only STON.fi and native Seeds order-book trades are unchanged.
- `dex/market.server.ts` adds an uncached `fresh` read option used for Ethereum token request sizing. Valuation comes from the existing allowed-pool market source, not a browser dollar figure. Ethereum token→TSD request sizing uses input token price, not net USDC output; TSD input is valued at its existing $1 convention. THORChain/Maya and Relay retain their existing server price sources. The cross-chain price feed has its existing short caching behavior; no new oracle or guaranteed-price freshness is claimed.
- `/swap` uses the same classification to reject quote results below minimum (or lacking valuation), removes their execution controls and excludes them from best-route selection. Shows the threshold beside the input amount; long refusals wrap on phones.

## Existing swaps and child steps

The new threshold is a **new whole-swap admission rule**, not a second mid-route minimum. Rechecking a smaller post-fee intermediate balance could strand an already-approved swap. Existing running swaps are not retroactively cancelled; internal cross-chain legs and approved parent routes retain their existing checks.

Pool swaps' internal TSD bridge calls now pass a server-only `dexSwapId`; the TSD starter re-reads the same owner's parent and requires matching active link, TSD direction, USDC coin, expected parent stage and an approval/wrapped parent before skipping this *new* admission minimum. No browser endpoint accepts this option. Existing bridge/provider minimums and all safety/approval gates remain unchanged. Wrapped parent requests check the whole input; their already-approved pool child is not rechecked for the new threshold.

The child option is not a general authorization bypass: it changes only this new minimum. Review that all ordinary callers still hit the guard and child stages are unreachable without existing parent approval checks.

## Verification

- New pure tests assert $9.99/$9.999999 refusal and exactly $10/$10.01 eligibility; explicit fixture 10 wTXC × $0.08 = $0.80 refuses, 125 × $0.08 = $10 passes (fixture price is not a live claim); missing/non-finite values fail closed; every route category and all three wrapped-token plans classified; other networks excluded.
- Isolated full Ethereum pool request test uses real `requestDexSwap` orchestration with mocked external I/O: ten wTXC and unavailable/invalid price refuse for a tester before balances, reservations or approvals; exactly $10 reaches the next balance check; fresh market read asserted. Relay request test similarly refuses $9.99 and unreadable values before money work.
- Existing focused swap/route tests: 85 passed, zero failures; new request/rule tests: 8 passed, zero failures. Full-suite outcome is recorded below after completion.
- Full suite: **1,917 passed, 6 skipped, 0 failed** across 167 test files, 10,964 assertions. Skips are the privileged PIN writer test and five existing advertiser integration checks. Preview's newest observed build entry was `build OK`; whitespace validation passed.
- Real signed-in Bobby flow on `/swap?from=wTXC&to=ETH&amount=10`: fetched live pool quote, displayed the $10 refusal and no pocket-swap execution panel. Changed input to 200 wTXC: live quote passed minimum and panel appeared. This only fetched quotes; **no swap request, approval, transfer or trade was executed**.
- Desktop at 1259×930 and phone at 390×844 checked. Phone refusal wraps, no horizontal overflow; zero runtime page errors observed. Screenshots inspected.
- No database migration, permission change, provider setting or balance alteration. Preview only; independent audit and publication outstanding.

## Limitations / auditor review targets

Input prices inherit existing allowed-pool/protocol sources; thin or manipulated pools can misvalue tokens. This threshold is an economic floor to avoid tiny Ethereum trades, not an anti-manipulation oracle or proof of realizable net value. Gas/provider fees may still exceed a $10 trade; normal fee checks remain.

Verify server guard coverage, tester non-exemption, missing-price refusal, internal-child exemption isolation, no mid-route interruption, and GUI quote filtering. Funded execution was intentionally not exercised. Publication still requires independent clearance.

Latest source commit ID is appended to the exported handoff.