# Wallet-link URL copy button — auditor handoff

## Scope
The shared LinkQr panel in `src/components/wallet/HmeWalletLinkCard.tsx` now has an outline Copy button beside its existing manifest URL. It covers initial links, coin updates and re-links without changing the link process.

## Behavior and security
- Copies exactly the manifest already visible in the panel, only on a member's click.
- Shows a checkmark and Copied after the clipboard write resolves, then resets after three seconds. The timer is cleaned up on unmount; success is tied to the displayed URL.
- A denied/unavailable clipboard shows manual-copy guidance, never false success.
- No new network requests, stored values, database changes, authorization changes, key operations, or sends. Existing URL expiry and QR behavior remain unchanged.

## Verification
Browser exercised the actual shared panel in an isolated view with a non-live example URL: clipboard equality, visible success, timer reset, clipboard refusal, desktop layout and 390px phone layout without overflow. No real link request was created. Existing link-rule tests also run for regression coverage; see handoff results.

Preview build reported OK; independent audit and an actual signed-in link-panel retest remain before publication. This check did not exercise an HME Wallet scan or wallet handoff.

The accompanying delivered handoff contains the latest commit ID.