# Seeds Advertiser Portal — Phase 1 draft review

## What to review

- `/advertise`: private advertiser requests; opens only accepted, unexpired, unrevoked invitations.
- `/advertise/{campaignId}`: campaign form, three reusable artwork sizes, per-placement overrides, actual five placement previews, written permission and submission receipt.
- Admin → Marketing → Advertiser review: create recipient-bound invitations, review evidence, request changes, approve/reject, revoke and inspect revision history.
- `/about/ads` remains public information and now links invited members to their workspace.

Only this draft was modified. No publish, acceptance, live invites, real emails, production campaigns/assets or production rows were changed.

## Reuse and gaps

All five exact specifications, shared creator brief, official Manrope/tokens, site shell, supplied logo and actual AdSpots renderers are reused. Original live admin upload/publish handlers, ad_placements lifecycle, public creative route and aggregate tracking remain unchanged. Preview IDs start with `preview`, preventing tracking; links inside previews do not accept clicks.

New private intake tables are necessary because the live placement model is publication inventory, not advertiser drafts or invitations. Phase 1 approval has no path to publishing. Coin-page targets use the existing THOR coin-page catalog; broader Seeds order-book assets may establish advertiser eligibility but do not invent new coin pages. HME project eligibility is documented and affirmed by the inviting admin, not a new external registry lookup.

Phase 2 is expressly deferred: capacity/conflict scheduling into existing placements, own-campaign aggregate reports, manual quote/currency/billing reference/payment confirmation, activation/pause/cancellation. No checkout, processor, public rate card, external advertiser category or public signup.

## Example accounts and review instructions

Three invented example accounts were added to this draft: advertiser-a@example.com, advertiser-b@example.com, ads-reviewer@example.com. Their throwaway password is `DraftAdsOnly-2026!`; this is example data, never a real member credential. Normal Seeds sign-in was not changed and no email/password login UI was introduced. Local tests used these disposable accounts directly through the draft auth API.

The example reviewer verified a genuine TOTP factor through the auth service for the end-to-end test; its secret was kept only in private temporary browser files and is not included here or committed. Bobby must use his own existing Seeds sign-in and fresh authenticator verification to exercise administrator controls. The example review account is not a production administrator.

Accepting a draft would automatically bring recorded structural changes into the app; this draft’s data and example accounts never move. Do not accept or publish until independent audit and Bobby’s explicit production approval.

## Authorization and storage

- 256-bit random invitation token returned once to the admin, SHA-256 stored only; token carried in URL fragment (never request path/query), immediately removed on the landing page, temporarily held in session storage across existing sign-in and removed before acceptance.
- Authenticated acceptance binds token to the preselected recipient and single campaign; acceptance is single-use. Every advertiser read/write/upload checks accepted, active invitation. Revocation/expiry blocks future access.
- Browser privileges explicitly revoked before narrow SELECT grants; owner-read policies apply to private campaigns/assets/events. No anon privileges. Invitations and all mutations are server-only. Direct member writes and privileged RPC calls returned 403.
- Every admin server handler requires existing role plus fresh authenticator proof; no new auth/admin system. Mutation procedures are service-role only, lock invitation/campaign and compare revision, and append event snapshots atomically. Audit UPDATE/DELETE denied/trigger-blocked. Approval checks active invitation again in a trigger.
- Private `seeds-creatives` is reused without changing browser policies. Intake files use `intake/{campaignId}/{assetId}.png`; original `ads/{uuid}.png` paths and public creative endpoint cannot expose intake artwork. Files immutable, upsert false.
- Authorized private previews expire in 300 seconds. Already-issued URLs can remain usable until expiry after revocation; no new previews issued after access ends.
- Uploads: 5/member/minute, fail closed on limiter errors, 30 immutable file revisions/campaign. Acceptance: 10/member/minute. Maximum input and final PNG 2,097,152 bytes. No arbitrary image URLs/fetches. Original live admin upload remains admin/fresh-code gated.

## Images

Client signature/container checks happen before decoding. Server independently checks signatures, dimensions, PNG CRCs, animation flags/chunks, JPEG frames/components and WebP streams; decodes/re-encodes itself using pure JS fast-png, jpeg-js and @stacksjs/ts-webp. PNG inflated scanlines are bounded with zlib maxOutputLength before decoding; JPEG has resolution/memory caps. Final PNG dimensions and size checked; source metadata not retained. No resize/crop.

Static RGB/sRGB only: 8-bit RGB/RGBA PNG and RGB JPEG; custom embedded profiles, indexed/grayscale PNG and CMYK/grayscale JPEG are refused with export instructions. PNG/JPG/WebP source animation is refused, not flattened. The existing browser normalizer now runs the same source inspector, a deliberate regression-hardening change; original live server upload logic is unchanged.

## Verified results

- 48 Bun tests, 0 failures, 146 assertions: existing ad rules/creative specs plus field/destination/date/eligibility/permission, image decoding/animation/CRC/input and final output limit, scoped read/direct-write/storage/RPC tests.
- Actual browser flow: invitation create with genuine reviewer TOTP → recipient acceptance → draft save → three reusable PNG/JPG/WebP uploads → five placements → submit receipt → admin change note → resubmit → six review checks → approval read-back.
- Approved edits return request to Draft; further review required. Wrong-size input shows an inline error beside uploader with actual dimensions.
- Cross-advertiser campaign blocked; non-admin sees existing Admin only screen. Expired/revoked/wrong-recipient invite acceptance refused; direct invite read, direct campaign write, privileged RPC and audit edit denied. Browser storage listing empty.
- All five actual preview image dimensions verified: 1200×675, 1600×200, 600×600, 1200×675, 1600×200. Desktop screenshots and 390×844 phone screenshots inspected; phone horizontal overflow false. Sponsored/advertiser/headline/CTA remain outside uncropped artwork.
- Preview compiler’s latest entry: build OK. No manual build/typecheck run. No production deployment test attempted.

## Remaining review limits

- Independent security review required, especially new decoder dependency behavior/resource limits on deployed Worker runtime. Only local preview runtime executed; no publish was used to test hosting.
- Artwork rights, ecosystem affiliation, 5% safe area and prohibited claims/control imitation require human admin review, not image OCR or automated truth checks.
- Invitation recipient picker shows latest 200 existing Seeds profiles; no public member onboarding or invitation email implemented. Links are copied manually, no SES or external side effects.
- Private signed URLs have a documented maximum five-minute residual lifetime. Failed/crashed upload cleanup is best-effort; unregistered private intake objects may require later admin cleanup.
- Example-data script creates disposable accounts only; browser-created example campaigns/assets are this draft’s data, not replayed into future drafts. No real names/emails copied.
- Existing root AGENTS.md has only 8 bytes free; new structural rules recorded in scoped `src/lib/ads/portal/AGENTS.md` rather than modifying user-owned root rules.

Commit ID is supplied in the Files copy generated after committing this work.