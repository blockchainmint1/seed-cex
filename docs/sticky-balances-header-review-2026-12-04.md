# Seeds — Optional sticky Balances table header

## Change
An unchecked “Sticky header” checkbox appears at the far right of the desktop Balances table heading, beside Actions. Enabling it constrains the table to 65% of viewport height and allows its rows to scroll while headings remain pinned at the top of that table. Disabling restores ordinary page scrolling. Mobile retains its existing coin list. Choice is local component state, not stored or sent to the server.

## Safety
Only presentation changes in the existing Balances route. No new server calls, data projections, permissions, addresses, monetary values or spending paths. Existing route metadata and private sitemap setting remain unchanged.

## Verification
Automatic preview build OK; diff whitespace check clean. Signed-in disposable-account browser at 1204×930, using an isolated empty-address linked view without attaching a wallet: unchecked default verified, enabled table scrolled 400 pixels while heading top remained exactly 327.328125 pixels, and off restored static headings. At 390×844 the table/control were hidden and original phone coin list displayed. Both screenshots inspected. No real member balance read-back performed, no coins or approvals sent. No new business rule or automated test asserted styling.

## Release
Independent audit before publishing. Latest commit supplied in the shareable handoff copy.
