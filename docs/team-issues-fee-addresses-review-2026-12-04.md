# Seeds Team issues: member fee addresses

December 4, 2026. Base `78e6c67`; delivery copy includes latest commit.

## Requested change

Bobby wants to click a held trade's paying member to find the current receive address for adding network-fee money. A credit-card-paid multi-coin welcome kit was recorded as a deferred roadmap task only; no checkout, funding, fulfillment or automatic sends were built.

## Implementation

- Extract the existing Accounts member-address popup into `src/components/admin/MemberAddressesDialog.tsx`. Accounts and Team issues now use the same component.
- Team issues paying-member names and bottom member names open the popup with that member's ID. Address copying, search, linked-pocket information, and separately warned legacy addresses are retained.
- Show existing network names in rows; make the shared EVM address searchable by ZCU/ZeroChill/Base and explicitly label native ZCU as ZeroChill and ETH as Base. No coin registry or network/sending logic changed.
- Existing `getAdminMemberAddresses` remains unchanged: authenticated middleware plus requireAdmin, newest active link, saved receive addresses with existing backfill fallback. No public addresses or keys added to the trade feed. No use of stale approval addresses for fee assistance.
- Root AGENTS.md already exceeds its size budget; shared-popup guidance recorded in the existing trade-issues folder guidance instead.

## Verification

- 28 existing account and member-contact tests pass, zero failures.
- Preview build OK; `git diff --check` clean.
- Playwright desktop 1234×930 and phone 390×844: shared popup opens with clearly marked example data, ISK copy reads back correctly through the browser clipboard, ZCU search finds the EVM row and hides unrelated rows. Screenshots inspected for fit and wrapping.
- Real signed-in owner navigation to `/admin/issues` reaches the authenticator unlock screen. No bypass attempted, no real address popup read-back possible without that unlock. Isolated popup checks are not live end-to-end verification.
- Existing leaf metadata inspected on Accounts, Team issues and index; no route or metadata changes.

## Retest and release

After audit, unlock Admin → Team issues, click the owing member (e.g. the ISK fee-short case), locate ISK and copy the current address. Compare with Accounts for the same member. For ZCU, select ZeroChill, not Ethereum/Base; for Base fee funding use ETH on Base.

No money sent, member message sent, permissions changed, settlement changed or publication performed. Independent audit and genuine unlocked-admin address comparison remain outstanding. Do not interpret an address display as an automatic funding instruction or a fee-size recommendation.