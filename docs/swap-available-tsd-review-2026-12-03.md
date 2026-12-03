# Swap availability: committed TSD excluded

## Scope
Bobby reported Swap showing 10,000 TSD even though the pictured account had TSD committed to trading. The form displayed the raw pocket balance and Max used that raw balance. Existing server TSD checks already subtract commitments; this change corrects the display and Max, not the sending rules.

## Changes
- `src/routes/swap.tsx`: use the existing authenticated `useSetAsides` read and Account's per-network allocation. Display Available to swap = balance minus commitments, clamped to zero. Display commitments separately. Max uses only that available amount and is absent while balance/commitments are unknown or the commitment read has failed.
- `src/lib/set-asides.ts`: pure `availableAfterSetAsides` calculation rejects missing, non-finite or negative inputs.
- `src/lib/set-asides.test.ts`: concrete reservation and matched-trade tests.
- `src/lib/xchain/tsd-free.test.ts`: isolated mocked regression of the existing shared server guard; 10,000 balance minus 9,940 commitments = 60; fully committed balance = zero; failed commitment read = null.

## Evidence
- Live read-only database inspection found HME Liquidity's open buy for 198,800 TXC at 0.05 TSD, reserving 9,940 TSD. No active matched trades were found for that account. Given the pictured balance of 10,000 TSD, that order alone leaves 60 TSD, not 10,000. This is not a fresh on-chain balance verification.
- Authenticated browser verification used Bobby's own account, not the separate HME Liquidity account. Available showed 1,948 TSD and Max filled 1,948. No runtime errors. Form screenshot inspected.
- 27 focused tests passed across set-asides, set-asides-audit, tsd-free and wrapped-chain request tests.
- Preview build log: build OK.

## Preserved protections and limits
No database writes, migrations, approvals, key access, trade cancellation or transfers performed. No changes to PIN/Telegram/2FA, tester access, fees, minimums, settlement or request-time spend checks. Display balances remain cached and commitment reads refresh every 30 seconds; server sending checks remain live and authoritative. Other open-swap TSD in-flight accounting remains in the existing server guard; this display patch does not redesign swap reservations.

## Independent review checklist
1. Account with commitments: available and Max never include committed funds.
2. Fully committed account: zero available, no Max; a manually typed excessive request is refused by the existing live server guard.
3. Failed commitment read: no raw balance fallback or Max.
4. Cancelling an order updates available after the authenticated commitment read refreshes.

Not published. No real-money request was submitted. HME Liquidity's UI was not exercised because signing in as another member requires separate permission. Independent review is required before publication.