# Disabled EVM bridge recovery — BX4/BX5/BX7/BX8/BX9

This is a repair candidate, not activation or payment-replacement permission. Admission, signing and LI.FI execution remain false. Recovery state is stored alongside each transfer in server-only `read_retry` and `review_resume_stage` fields. No transfer records, balances or approvals were edited during preparation; the bridge table was empty.

## Payment deadline and late confirmation

Saved reset, approve, burn and mint payments are followed from their original signed evidence. Only missing or mempool-pending transactions (no positive confirmation count) reach `needs_review` at 20 minutes from evidence creation. Mined transactions continue toward final canonical confirmation; a noncanonical answer never confirms a payment or frees capacity. Review is non-terminal: input/fee holds, both USDC lanes and nonce ownership remain.

Temporary deadline and unavailable-read reviews carry a restricted original-stage tag. The same fenced worker used by the minute job, Telegram continuation and My swaps keeps checking the ORIGINAL saved transactions without rebroadcasting, signing or replacing evidence. Recovery itself retains holds, except when the existing verified final-payout path completes the transfer:

- Late successful final burn → `origin_sent`; the normal watcher then releases origin holds only on finality, fetches the attestation and follows mint/payout verification.
- Late successful final mint → `destination_sent`; normal verified native-USDC receipt/payout rules still decide completion. A verified final third-party mint can also complete it; pending or unavailable discovery cannot substitute for delivery.
- Late successful reset/approval → `ready` only after all relevant saved evidence is final and current allowance, pocket link, pinned contracts, provider, minimum and exact original calldata/value remain acceptable. No saved origin is bypassed: if present, its confirmation controls the target stage instead.
- An exhausted unavailable-read review with no signed payment may return to `ready` only after those same fresh checks recover; an attestation-stage receipt outage may return to `attesting` only after the saved burn is successful, final and canonical.

Validation mismatch, refused on-chain payment and untagged reviews do NOT automatically resume. Unknown targets and absent/nonfinal/refused burn evidence leave the review and holds unchanged. A later signature, if needed by the next normal stage, still requires the unchanged signing gate, original spent owner approval, same linked pocket, fresh fee/capacity checks and signer lease. The review branch has no signing capability.

BX9 adds one bounded exception for a tagged `ready` review with NO saved origin payment: a final canonical refused reset/approval, a changed wallet link, changed provider/minimum, or changed approved calldata/value ends as `failed` through the same fenced worker transition as the live ready branch. That normal terminal transition releases input, origin/destination fees and both swap lanes through the existing database trigger; recovery never releases holds directly. Any saved origin payment, including a refused one, prevents this automatic exit and keeps the original evidence under review. Missing allowance and other unavailable reads stay in review.

Saved origin evidence is adopted before allowance/requote; saved reset/approve evidence before allowance; saved destination evidence before third-party lookup. This avoids a second transaction after interrupted evidence persistence.

## Durable retries and progress

Only typed unavailable reads retry: absent RPC contract/implementation/messenger answers, absent market valuation, fetch failures/HTTP 408/429/5xx, unavailable allowance or canonical burn receipt. Requote/allowance/burn-receipt counters live in `read_retry`, independently of error messages. The first three failures schedule 15, 30 and 60 seconds earliest eligibility; fourth enters a tagged review. Successful reads clear their own counter; successful stage transitions clear counters and reset backoff. Owner polls and jobs both honor scheduled retry delays.

Known wrong contracts, malformed fee information, insufficient known dollar input, changed routes/minimums/calldata and missing MessageSent in a valid canonical burn receipt remain refusals/review, never unavailable-read retries. Iris attestation and LI.FI tracking keep their previous read-only retry cadence.

Every successful status transition makes the next normal stage immediately eligible, allowing the existing bounded five-step loop to advance. Successfully signed reset/approve payments reset the waiting backoff too. Pending network responses still back off up to five minutes. Internal retry counters are omitted from the member response; legacy message markers are stripped by the owner list formatter. Unrelated exception logging cannot erase counters or review reasons.

## Checked entry points and safety rule

The rule is: a slow original payment must remain recoverable, without paying twice or freeing coins before confirmation.

Read this turn: Swap previews (no request wiring), My swaps owner listing/cancel flow, authenticated bridge request/list/cancel functions, Telegram continuation, the existing authenticated minute job, shared bridge worker, lane loader, shared EVM nonce evidence checks, capacity acquisition/payment recorder functions (0229), permanent transfer/evidence guards and terminal-only hold-release trigger (0226/0227). They use the same worker or retain their existing gates/fences. Only the worker/recovery rules and owner message formatting needed behavioral changes; no schedule, permissions, signing gate or other engine was changed.

## Manual handling and replacement boundary

1. Do not close a reviewed transfer, release holds, switch providers, or use a new nonce because it timed out.
2. Inspect original evidence privately: sender, chain, nonce, exact calldata/value, approval terms and gas/capacity budget. Compare independent node answers and canonical receipts. Never publish member ids, addresses or signed bytes in migrations/reports.
3. Let the tagged worker recover late final evidence through the normal stages. Validation/refused-payment reviews require separately approved investigation, not an ad-hoc status edit.
4. If a transaction is truly underpriced, this candidate STILL has no fee-bump/replacement recorder or signing action. Do not send a replacement manually outside the controls. A future separately audited mechanism must use the SAME nonce and exact authorized payment calldata/value/recipient, retain original evidence immutably, persist replacement bytes BEFORE broadcast, verify worker/signer leases and capacity, track both hashes and credit at most one payment. Increased fees outside the approved budget need owner approval.

BX4 replacement support remains absent. The owner must accept the restricted procedure in writing for any tester release, with auditor approval; no general activation clearance is implied.

## BX6 and remaining activation requirements

BX6 is closed by the auditor: legacy delegation creation always refuses through both the installed INSERT trigger and `grantAuthorization`; the table was empty in the preceding read-only investigation. The older signer remains unchanged. Reopen BX6 before restoring delegation creation.

Still required: independent review of this BX7/BX8 candidate; tester-only UI/admission/signing showing exact hashed terms; owner-funded Circle transfers BOTH ways with manual real-Iris-offset checks and final payouts; BX3 daily-limit scope decision; written owner acceptance of the restricted replacement procedure; Circle implementation-upgrade monitoring; separate member clearance. LI.FI stays disabled until exact deposit/fill correlation is reviewed and funded-tested.
