# Private advertiser intake

- Intake remains separate from ad_placements; approval is never publication. Why: Phase 1 must not change live inventory or duplicate scheduling.
- Every advertiser read/upload/write needs authenticated identity and accepted, unexpired, unrevoked campaign invitation; invites are recipient-bound and stored hashed, supplied in URL fragments only. Why: leaked links cannot expose another advertiser's work or enter server URL logs.
- All admin handlers use requireAdmin before loading privileged clients; mutations lock campaign/invitation rows and append revision snapshots atomically. Why: review must not approve a stale revision or bypass authenticator proof.
- Submission artwork stays immutable in private seeds-creatives under intake paths, never ads paths; no browser storage grants and no public artwork route. Why: submissions cannot become public by attaching a path to the live renderer.
- Source-image inspection bounds dimensions before pure JS decoding; the server re-encodes its own PNG and never trusts browser normalization. Why: animation, malformed input and metadata must not become an active-file surface.
- Manual copyable invitation links only; email sending is not introduced in Phase 1. Why: draft tests must not contact real inboxes or change ecosystem sign-in.