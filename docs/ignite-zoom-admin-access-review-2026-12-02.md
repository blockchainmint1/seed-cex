# Ignite Friday Zoom: admin access

## Requested change
Allow signed-in Seeds admins to see the Friday Zoom link and passcode, alongside confirmed Ignite registrants.

## Scope and security
- The existing authenticated getMyIgnite handler uses the same server-verified admin role check for recordings and the Zoom meeting.
- No role assignments, registration records, payment rules, or public endpoints changed.
- Meeting credentials remain inside the authenticated handler, absent from public constants.
- Ordinary members without a matching confirmed seat remain excluded; beta status alone does not grant access.

## Checks
Added concrete tests for admin access without a seat, retained confirmed-student access, and denial for ordinary nonregistrants. Test and browser results are recorded in the auditor copy after verification.

This change requires third-party review before publishing; it does not imply prior changes are cleared.