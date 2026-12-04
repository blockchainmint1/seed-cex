# Seeds — sortable Balances headings

## Summary
Members can click Coin, Balance, In trades, Available and Value to reorder their Balances list. Coin starts A–Z; amounts start largest first; another click reverses direction. An arrow and aria-sort expose the active direction. Actions is not sortable; its Sticky header checkbox is preserved.

## Scope and safety
- Presentation only: no server functions, database schema, grants, sign-in rules, approvals, key access or sends changed.
- The browser sorts the complete existing filtered list before the 25-row pagination. Native and token rows remain interleaved in their sorted order on desktop and phone.
- Default ordering is unchanged until a heading is clicked. Changing sorting resets pagination to the first page; choice is not persisted or transmitted.
- Values are the existing confirmed balance, existing set-aside amount, existing available amount and existing dollar estimate. Arriving deposits are never added.
- Unknown numeric amounts stay last in both directions. Zero is known, ties preserve original order. Extra token dollar values and set-asides remain unknown as displayed.
- Suspected-spam tokens sort under their neutral display label, not their hidden raw symbol. Existing visibility and action checks remain intact.

## Changed files
- src/lib/account/balance-sort.ts — pure typed ordering and direction helpers.
- src/lib/account/balance-sort.test.ts — numeric ordering, all five keys, pagination, null/invalid values, stable ties and immutability.
- src/routes/_authenticated/account.balances.index.tsx — headings, browser sort state and mixed row rendering.
- src/lib/account/AGENTS.md and roadmap.md — rule and verification record.

## Verification
- 17 focused tests passed across balance-sort, token-visibility and row-actions (76 assertions).
- Preview build OK; git diff --check clean.
- Read-only signed-in check on the owner's real linked Balances page: all five headings clicked in both directions; actual mixed native/token alphabetical order checked.
- Sticky header retained its position during internal scrolling; desktop screenshot inspected.
- 390×844 phone layout inspected; no horizontal page overflow, table hidden as before.
- No page errors observed; no coins, approvals or member records changed.

## Auditor checks / remaining gate
Review ordering and row rendering for mixed list correctness, token-label protection, unchanged actions and confirmed-only values. Independently audit before publication. No publication performed.
