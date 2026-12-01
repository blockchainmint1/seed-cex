# Seeds PIN setup — independent auditor handoff

Date: December 1, 2026

## Scope and deployment

Bobby requested a separate Seeds PIN that members can create during setup if they skip Telegram. This revision adds **enrollment only**. It is not published. Migration `0137_approval_pin_enrollment.sql` has been applied to the shared project database; it is additive, and existing production callers remain compatible.

`PIN_EXECUTION_ENABLED` is false. No execution function reads the PIN table. No PIN verification endpoint exists. The Telegram approval handlers, trusted-chat rules, send-approval consumption, order placement, swaps, withdrawals, P2P and loans are unchanged. **A saved PIN cannot authorize money movement.** No real coins moved during this work.

## User flow

On `/welcome?step=alerts`, members without connected Telegram can select **Skip Telegram — set up a PIN**. The form asks for a six-digit PIN and confirmation, masks both values, and requires a purpose-specific identity confirmation. Connected Telegram members retain the existing flow. PIN setup remains optional, and continuing/skipping does not grant trading access. The summary distinguishes a saved PIN from an enabled execution method.

Weak repeating and sequential patterns are refused. Leading zeroes are preserved. Six digits and these pattern rules are implementation defaults, not a claim that a PIN alone is sufficient for large transfers.

## Security boundaries and files

- `src/lib/approval-pin/rules.ts`: enrollment-only gate, length/pattern validation and setup eligibility.
- `hash.server.ts`: per-credential 32-byte random salt; owner-bound PBKDF2-SHA256 (100,000 iterations), followed by HMAC-SHA256 with a dedicated 64-character server-only `SEEDS_APPROVAL_PIN_SECRET`. Existing WebCrypto APIs are used; no native dependency added. Missing protection settings fail closed.
- `pin.functions.ts`: authenticated, bounded-input wrappers; owner derived from the verified session, never browser input. Existing CSRF/bearer middleware remains installed.
- `pin.server.ts`: only revision/configured/execution-enabled status returns to the browser. Hash work requires successful identity confirmation. One-time proofs are consumed before hashing/writing; a later failure requires a new confirmation. No PIN/hash/salt is sent in receipts or events.
- `src/lib/step-up/*` and `components/account/StepUp.tsx`: add isolated `approval_pin` purpose. Both enrollment and replacement require a valid signed setup intent, followed by existing step-up. No first-factor shortcut. Purpose isolation prevents wallet/chat proofs from enrolling a PIN.
- `components/account/ApprovalPinCard.tsx`: transient masked inputs only; no plaintext PIN in browser storage. Reset form/proof state after save/failure; remove completed setup intent.
- `drizzle/migrations/0137_approval_pin_enrollment.sql`: `approval_pins` and `approval_pin_events` have RLS and no anon/authenticated grants or policies. Service role reads them; only service-role `set_approval_pin` can mutate credentials. It locks per owner, compares expected revision, refuses missing profiles, caps successful changes at six/hour, and writes the credential and event atomically. Events block row edits/deletes and contain no credential material.

## Important review decision before execution is implemented

Bobby's threat model is someone holding an unlocked phone with access to email and Telegram **but not knowing a separate Seeds PIN**. That PIN provides useful additional protection. It is a knowledge factor, not automatically a third independent factor category. Avoid implying that the factor-count terminology negates its practical benefit.

**The current enrollment/replacement step-up inherits existing recovery options, including Honest.Money email and trusted authenticator checks. That is acceptable only as inactive enrollment preparation; it is not a sufficient reviewed PIN-reset design for Bobby's unlocked-phone threat model.** Before enabling PIN approvals, decide and implement protected replacement/recovery so access to that same phone cannot simply reset the PIN and approve a payment. Review fresh-login assurance, old-PIN requirements where appropriate, lost-PIN recovery, holds/re-linking, notifications and revocation of outstanding decisions. No claim is made that these protections are implemented.

The execution phase must also add account-wide atomic guessing limits and lockouts that survive parallel requests, transaction-bound single-use decisions showing exact asset/amount/destination/price bounds, owner/link checks, credential version binding, replay/concurrency handling, expiry and cancellation, per-order approvals with cumulative fill caps, and consistent checks across every sibling money path. Preserve existing withdrawal email/TOTP requirements unless Bobby separately approves a policy change. Do not enable PIN decisions merely by flipping the enrollment constant.

## Verification and limitations

- Focused checks: **92 passed, 1 skipped, 0 failed** across seven test files, 312 assertions. Includes existing onboarding, step-up, pocket-send and withdrawal rules.
- Full suite: **1,909 passed, 6 skipped, 0 failed** across 165 files, 10,898 assertions. Skips are this privileged PIN writer integration test and five pre-existing advertiser access integration checks.
- New tests cover Telegram-skip eligibility, inactive execution, six-digit/weak-PIN handling, deterministic and owner/pepper/salt-bound hashing, missing-secret refusal, purpose/expiry/used-proof isolation, and mocked full enrollment refusals before any writes for missing intent, failed identity confirmation and stale revision. Mocked protected save and read-back succeed and return no secret material.
- Real database privilege/RLS assertions passed. Rollback-only credential-writer/history/CAS/cap test is retained but **skipped** because the managed sandbox connection cannot execute the service-role-only writer. Privileges were not widened to run a test.
- Real signed-in temporary test member: Telegram-skip option opened the PIN form; entering matching six-digit values left Save PIN disabled until identity confirmation; no PIN appeared in local/session storage; reopened inputs were empty. Desktop and 390-pixel phone views rendered; phone had no horizontal overflow. Screenshots contained no entered PINs.
- **Successful real save → database → UI read-back was not verified**: the temporary session could not supply a genuine post-intent sign-in or trusted identity proof. No bypass, backdated intent or forged trust record was used. Run this with a real fresh sign-in, then test replacement and wrong-account/direct RPC requests before clearance.
- Preview's newest observed entry was `build OK`; whitespace check passed. Independent security review and publication remain outstanding.

## Review targets

1. Inactive enrollment is isolated from every execution path and production is not published.
2. Credential/hash privacy, service-only mutation and immutable event integrity.
3. Step-up purpose isolation, intent freshness, replay and parallel saves.
4. Workers hash parameters/CPU behavior in deployed hosting.
5. Explicitly approve the stronger reset/guessing/transaction model before money approval wiring.

The delivered copy includes the exact source commit ID. Database migration journal/type regeneration are included in that commit.