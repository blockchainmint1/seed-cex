# Disabled EVM bridge recovery — BX4/BX5

This is an operator review procedure, not permission to activate or replace a payment. Admission, signing and LI.FI execution stay false. No database migration or live-row change accompanies this repair.

## Payment deadline

Every saved reset, approve, burn or mint is checked against its own evidence creation time. After 20 minutes without a final canonical outcome, it moves to `needs_review`, even if a node still sees it in the mempool or reports partial confirmations. A verified final Circle payout can still complete the bridge before the review transition. An unavailable or nonfinal third-party mint lookup cannot hide that deadline.

`needs_review` is not terminal. Input and fee reservations, both USDC lanes, and saved nonce ownership remain. This prevents a second send; it does not make reserved coins available. The member sees “Needs a team check”. There is no automatic replacement, cancellation transaction or fee bump.

Saved origin evidence is adopted before fresh reads. Saved reset/approval evidence is followed before allowance reads. Saved destination evidence is adopted before third-party mint discovery. Thus a process interrupted after evidence persistence cannot bypass its deadline or sign a different payment.

## Explicit unavailable-read retries

Only `BridgeReadUnavailable` can use the durable retry path: absent contract RPC answers, absent implementation-code answers, missing market valuation, fetch failures or HTTP 408/429/5xx, unavailable allowance, and a temporarily unavailable canonical burn receipt. Requote/allowance/burn-receipt retries persist a stage-specific counter in the existing error field. The first three failures schedule 15, 30 and 60 second delays; the fourth failure enters `needs_review`, not `failed`. Delays are earliest eligible times, not promises about the minute job's timing.

Both owner polling and the minute job respect `next_attempt_at`; claims preserve the retry marker. Known wrong contracts, invalid fee terms, insufficient known dollar input, changed route, changed minimum or changed burn calldata remain hard refusals. A valid canonical receipt without a MessageSent event still needs immediate review. This does not create a general retry mechanism for all provider errors; the attestation and other existing tracking paths retain their existing behavior.

## Manual handling of a stuck transaction

1. Keep the transfer in `needs_review`; do not close it or release holds merely because it timed out. Do not start a new bridge provider or use a new nonce.
2. Privately inspect the original saved signed transaction, sender, chain, nonce, exact calldata, gas parameters, capacity reservations and approval terms. Read independent network answers and canonical receipts. Do not put member ids, addresses or signed raw bytes in public migrations or reports.
3. Check both the original transaction and any Circle destination nonce/event/payout. An attestation or increased balance alone is not proof of delivery. Record the operator's observations privately.
4. If finality is established, recovery must continue using the original evidence and normal verified-payout rules. No ad-hoc status/hold edits are authorized by this document.
5. If the original is genuinely underpriced and requires replacement, stop here: this release has no audited replacement recorder or signing action. A later, separately reviewed replacement mechanism must use the SAME nonce and exact authorized payment calldata/value/recipient (only permitted fee parameters change), retain the original evidence immutably, persist the replacement bytes BEFORE broadcast, verify signer and worker leases and capacity, and track both hashes so at most one payment is credited. Never overwrite the original evidence or use a new nonce as a “retry”. Owner approval for any increased fee beyond the authorized budget is required. Do not run a manual wallet send outside those controls.

The deadline portion of BX4 is prepared; actual replacement support is deliberately not supplied. Ask the auditor whether this restricted procedure is acceptable for a tester-only release. It is not general activation clearance.

## BX6 investigation

Live read-only investigation on 2026-12-14: zero rows in `wallet_delegations`; zero active EVM delegation rows and zero matching saved pocket addresses. The installed `wallet_delegations_no_new` BEFORE INSERT trigger calls `wallet_delegations_retired`, which always raises. The `grantAuthorization` server function also always refuses. Therefore the older `settleEvmLeg` delegated-key branch cannot currently load an authorization; it uses the HME pocket path instead. The legacy signer is unchanged. If delegation creation is ever restored, BX6 must be reopened before use; zero current rows is not a permanent architectural guarantee.

## Remaining activation conditions

- Independent review of this repair candidate (the previous clearance applies to 0a8940a with all switches false).
- Tester-only admission/signing and UI presenting the exact hashed route terms, separately reviewed.
- Owner-funded Circle transfers both directions with a manual check of real Iris v2 message offsets and verified final payouts.
- BX3 daily-limit scope decision before non-tester admission; no limit changes are included here.
- Circle implementation-upgrade monitoring/maintenance procedure.
- Separate member clearance; LI.FI stays disabled until exact origin deposit/destination fill correlation is reviewed and funded-tested.
