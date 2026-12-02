# Ignite Friday Zoom — review note

Adds the supplied Friday meeting link to the Ignite class page as a video-shaped join panel, labelled “Friday Zoom Link”, with the supplied passcode beneath. Clicking opens Zoom in a new tab; this is not an embedded Zoom meeting or a recording.

The URL and passcode are literals inside the authenticated `getMyIgnite` handler, not public client constants. They are returned only when the authenticated member has a confirmed registration whose class matches the viewed Ignite class. Administrative status alone does not grant this new meeting link, per the request for registrants only. Existing admin recording access remains unchanged. Unpaid, cancelled, absent and other-class seats do not qualify. Once a registrant receives a meeting link, Seeds cannot prevent that person sharing it; Zoom controls entry to the actual meeting.

No database, payment, registration or role changes. The existing two recordings and PDF are preserved.

Verification: 25 focused class/access tests pass; preview build OK. Browser confirms the signed-out page does not contain the meeting URL and an authenticated admin without a confirmed Ignite seat receives no meeting panel. Real registered-seat rendering, phone layout and joining Zoom could not be verified using the available owner session; a confirmed registrant should check these before publication. No account or registration was changed to bypass this limitation.

Changed code: `src/lib/ignite.functions.ts`, `src/lib/ignite-registration.ts`, adjacent registration tests, and `src/components/ignite/RegistrationFlow.tsx`.

Independent review required before publishing.