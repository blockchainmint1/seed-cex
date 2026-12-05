# Balances asset → Activity — auditor handoff

## Scope and rule
Clicking an asset in Balances opens the existing private Activity page filtered to that coin. A mouse/keyboard tooltip says “Click to see activity.” The selected coin must stay selected when switching Activity sections, reloading or using browser history.

## Implementation
- Desktop main rows and phone main rows use one AssetActivityLink; extra/re-link/token rows use it via TokenName. Suspected-spam labels remain neutral until revealed. No external token link is opened.
- `src/lib/activity/activity-search.ts` validates optional coin and tab search parameters (trim/uppercase, bounded length, no control characters) and matches either asset in an order/trade market.
- Activity uses its existing sent/received coin filter for All activity, order rows, swaps, P2P, deposits, withdrawals, AI, notices, counts and CSV rows. Open orders and Trade history have separate pair-based lists and now match either side. Section and statistic links preserve the filter.
- The existing Coin selector is URL-backed and appears above sections; Clear removes the filter. Assets without recorded history remain selected and show no unrelated rows.
- Account-wide Cancel all is hidden under a coin filter: its server action is still account-wide, so it must not appear to operate only on the filtered orders. Individual cancellation and all server permissions remain unchanged.

Activity continues matching coin symbols across networks, as its existing data model does; this change does not add contract/network-specific history. Duplicate symbols can therefore share results. No database schema, server function, transfer, setting, settled record or wallet change.

## Checked locations
Read desktop/phone main and extra asset-label paths; all Activity section render paths, summaries, notices, CSV selection, separate open-order/trade lists, deposit toggle, and existing symbol matcher. All use the selected coin except the deliberately hidden account-wide bulk action. Background deposit collection and database records are not filtered or changed by this display-only feature.

## Verification
- 16 focused tests passed (search validation, pair matching, send/receive filters, existing history and balance sorting).
- Full suite: 2,135 passed, six pre-existing privileged-database skips, zero failed; 2,141 tests across 204 files.
- Actual linked-member browser flow: Balances TXC link and tooltip, Activity TXC selection, section changes, nine real TXC trade-history rows (all TXC/TSD), reload, Clear, browser Back, a no-history coin, filtered bulk-action absence, phone tap and no document overflow. No browser errors.
- Preview build OK. No approval or money-action button clicked; normal Activity visit performs its existing deposit refresh. No new order, swap or send created.

Independent audit remains before publication. Latest version commit is included in the delivered handoff.