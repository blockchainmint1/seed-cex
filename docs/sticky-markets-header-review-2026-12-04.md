# Seeds — Optional sticky Markets table header

## Change
An unchecked “Sticky header” checkbox appears at the far right of the desktop markets table heading, in the last heading cell. On phones, where that cell is hidden, the same unchecked control appears above the table beside the coin search. Enabling it constrains the table to 65% of viewport height and allows its rows to scroll while headings remain pinned at the top of that table. Disabling restores ordinary page scrolling. Sorting, search, sponsored row, row links and all footnotes are unchanged. Choice is local component state, not stored or sent to the server.

## Safety
Only presentation changes in the public `/markets` route. No new server calls, data projections, permissions, addresses, monetary values or spending paths. Existing route metadata, sitemap setting and head tags remain unchanged.

## Verification
Automatic preview build OK. Browser at 1204×930 and 390×844 on the public page: header control found and visible; with it off the heading was static and the table box was not vertically scrollable; with it on the heading position became sticky, the box became scrollable (603px visible of 1014px), and scrolling 500px then to the bottom left the heading top at exactly the same position; switching off restored static headings. On the phone view the above-table control worked, the table scrolled inside its own region, and horizontal overflow measured 0 (no sideways shift). Screenshots inspected. No new business rule or automated test asserted styling.

## Release
Independent audit before publishing. Latest commit supplied in the shareable handoff copy.
