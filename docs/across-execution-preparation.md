# Across Ethereum / Base integration — remaining execution requirements

This is partial preparation, not a completed bridge. Quote previews are nonselectable and all transfers remain unavailable. The current integration uses Across v1, not the deprecated legacy Swap API used in older Uniswap/Across guides. An Across route is not labelled a Uniswap pool route: the provider must establish the actual execution path.

## External dependency

Request developer access at https://docs.across.to/introduction#get-your-api-key. Across reviews applications and supplies the integrator portal after approval; no portal URL is assumed. No Across credential or workspace connection was available during preparation. `ACROSS_API_KEY` is a server-only direct-provider credential slot; if using a Lovable custom connector instead, replace the direct transport with the approved connector gateway and its returned environment names before making authenticated requests.

## Before enabling a send

1. Confirm the current v1 API serves Ethereum USDC → native Base ETH and the reverse with real capabilities and price responses; no production availability is claimed by the synthetic tests.
2. Obtain and independently pin Across's attestation signer from onboarding. Request attestation, recover its signer and compare all bound funding terms, token/chain/recipient, minimum output and refunds against the signed message. Never trust the signer field in the same response as its signature.
3. Independently verify origin contracts/bytecode and decode each approved transaction. Reject unrecognized actions, arbitrary signatures, extra calls, mismatched amounts, networks or destinations. Exact ERC-20 approval only; wait for its successful receipt and reread allowance.
4. Build a server-owned resumable swap ledger with immutable member/link/input/minimum fields, SQL reservation/caps, global ten-open-swap accounting, shared-pocket lanes and spend set-asides. Include it in close-account blockers, unlink/move-link blockers, Activity and My swaps.
5. Preserve current member-selected approval method, one parent approval for the complete route, re-quote no more than 1% worse than displayed, fresh server input valuation ≥$10 for either Ethereum direction, fee preflight before moving anything, own-pocket payouts/refunds and no Seeds fee.
6. Simulate deposit, use the existing EVM signing lock and KMS ownership guard, persist exact signed bytes and hash before broadcast under a fenced step claim. Recover only that transaction, never sign a replacement merely because a request ended.
7. Run current authenticated minute-job advancement; track `/v1/transfers/{orderId}` through settlement/refund. Independently verify successful on-chain payout token, network, recipient and actual delivered amount. Do not report success from a provider label, receipt status alone, elapsed estimate or balance increase.
8. Show provider fees, expected/minimum receipt, source ETH fee and each route step; add explicit stopped/refund/uncertain-payment states without authorizing another send. Complete funded approval/deposit/interruption/recovery/delivery/refund tests with owner authorization.
9. Independent security audit and Bobby's release approval before publishing or opening execution.

## Source references checked during preparation

- https://docs.across.to/openapi.yaml
- https://docs.across.to/introduction/quickstart
- https://docs.across.to/introduction#get-your-api-key

The root AGENTS.md is already above its protected size budget; new module rules are documented in src/lib/across/AGENTS.md rather than editing protected existing rules.