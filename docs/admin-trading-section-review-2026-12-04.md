# Unified Trading admin section — auditor review

## Scope
Presentation-only change: one Trading sidebar entry and shared Orders & trades, Team issues, Resolved issues and Lessons navigation. Existing URLs remain unchanged. New private URL: /admin/resolved-issues.

Resolved issues reuse the existing admin-gated getTradeLessons response and its existing 90-day window and sampling limits (up to 300 incident trades). Only settled, timed_out and refunded records appear; outcomes are distinguished. This is not a new full-history export or manual resolution mechanism. Dates displayed are match dates, not invented resolution timestamps. Current held-trade diagnostic summaries are deliberately not shown as completed-case summaries.

## Security boundaries
No server function, schema, role, grant, approval, settlement, signed transaction, member message or payment path changed. AdminLayout still checks the existing admin gate; getTradeLessons still checks requireAdmin. The new route is excluded from the sitemap, noindex, and has its own metadata. No public data endpoint added. Existing member-address popup remains unchanged.

## Verification
Four focused tests pass (11 assertions) covering terminal outcomes and exclusion of incomplete/held states. Preview build OK and git diff whitespace check clean. Browser verification at 1234×930 and 390×844 exercised the actual shared tab and resolved-page components using isolated synthetic data and an in-memory router: all four tabs and active states, outcome filtering, ID search, held-record exclusion and no page overflow passed. Screenshots visually reviewed. Real signed-in /admin/resolved-issues correctly reached the authenticator unlock screen; real unlocked-admin record read-back remains unverified. No protection bypass attempted. No real coins moved, messages sent or member data changed. Independent review is required before publication.

## Retest
After normal admin unlock, open Trading and click all four tabs; confirm old bookmarks still work. Compare resolved trade IDs against Lessons, filter each outcome and search an ID. Check both desktop and phone navigation. Confirm Team issues recovery buttons and member-address controls remain intact.