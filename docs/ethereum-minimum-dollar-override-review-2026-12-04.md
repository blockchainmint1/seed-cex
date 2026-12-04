# Seeds: Ethereum minimum and missing-dollar-value opt-in

## Owner-approved scope
Ethereum whole-swap input minimum is now **$3**, replacing $10. Direct Ethereum pool swaps offer an unchecked checkbox when a live executable pool quote exists but the independent input dollar valuation is missing.

## Safety boundaries
- The checkbox skips only null/undefined dollar valuation. Known values below $3 and zero, negative, NaN or infinite values remain refused.
- The authenticated start request repeats a fresh server dollar valuation. An explicit boolean is required; default is false.
- Capped/non-tester members still cannot proceed without valuation: their existing spending-limit guard remains intact. Pilot access remains unchanged. Unpriced tester rows retain the existing amount_usd=0 representation; this is not a $0 market-price claim.
- No actual pool quote, output floor, re-quote tolerance, balance/set-aside check, lane reservation, approval, fee check or execution simulation is bypassed.
- The opt-in applies to direct pool requests only, not other or multi-step route starters. Changing coin/amount clears quote and opt-in. Confirmation discloses unknown valuation.
- Ethereum gas estimation was not changed by this request.

## Verification
30 focused tests pass (minimum boundaries, missing/invalid value opt-in, real server request isolated below-minimum/missing-route refusal, and existing pool safeguards). Automatic preview build OK; diff whitespace check clean.
Signed-in disposable-account browser: real 0.013672 XAUt → USDC quote succeeded. With only dollar valuation removed in an isolated client test, checkbox starts unchecked, checking exposes the live route, unchecking hides it, changing amount clears it. Screenshot inspected. No order, approval, key access or coin send was initiated.

## Auditor checks before publishing
Review the explicit request boolean and independent capped-member price guard. Run an authorized funded missing-dollar-value case through approval and receipt, including a fresh server value below $3 and an insufficient-fee case. That funded send flow has NOT been verified. No publication performed.

Latest commit: supplied with the shareable copy after commit.
