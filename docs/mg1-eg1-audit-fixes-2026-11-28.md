# MG1 / EG1 approved audit fixes — 2026-11-28

Owner approved both findings from `seeds-monero-gateway-and-open-stage-review-2026-11-28.md`, reviewed baseline `4a34070`.

## MG1 — Monero request storage

- New deployments give the proxy its own `/tmp` tmpfs: 64 MiB, mode 0700, nosuid/nodev/noexec, owned by the numeric UID/GID of `seeds-monero-proxy`. PrivateTmp remains enabled, swap/core protections unchanged.
- Ownership is essential: a mode-0700 mount owned by root would prevent the unprivileged gateway from creating request files.
- Existing-host paste commands come from `paste_commands.py ram watch|signer`. Each checks the configured role, writes only a proxy service drop-in, reloads systemd, and restarts only the proxy. It does not replace credentials, wallets, blockchain files or proxy code.
- Success requires the running process's mount namespace to report `/tmp` as tmpfs and the proxy user to have write access. No passwords or keys are printed.
- Curl digest authentication, method allowlists, private RPC binding, RAM-only signer wallet directory and no-network signer wallet remain unchanged.
- No claim that the hosts have been updated: Bobby must run both commands and return their verification output before any signer use. Existing disk remnants, if any previous key-bearing request was made, are not erased by this change. No member signing test has been performed in this session.

## EG1 — Sui epoch-boundary indexing margin

- Read current system state before the transaction lookup, as before, now retaining both epoch number and `epochStartTimestampMs`.
- A `notFound` for the requested digest can be expired only in a strictly newer epoch and at least 600,000 ms after that epoch's start.
- Missing, invalid, unsafe, zero or future start timestamps and invalid clocks fail closed (keep waiting). Successful transaction evidence is still read first and wins over expiry.
- No change to signatures, payment amounts, approvals, broadcasting, stage gates, two-host expiry checks in the caller, or stored rows. No automatic resend or refund.
- This does not retrospectively repair already-failed Sui records. The auditor's instruction to manually verify any old epoch-boundary failure before refund remains applicable.

## Verification

- Full Bun suite: **1,750 passed, 0 failed**, 143 files.
- Monero Python tooling: **21 passed**, including full wrapped bash syntax checks (no stderr), role guards and private RAM mount ownership assertions.
- Focused native-send test file: **55 passed**, including 599,999-ms rejection, 600,000-ms acceptance, same-epoch rejection, and malformed/missing timing.
- Preview harness: **build OK**, 2026-11-28T18:16:05Z. No manual build/typecheck run.
- No live Monero service changes, key loading, wallet creation, deposits, withdrawals, or Sui send/failure transitions were executed. Runtime tmpfs verification is in the supplied commands for the real hosts; this sandbox does not reproduce their systemd environment.

## Deployment sequence

1. Review this patch and the generated commands independently.
2. Run `monero-10-node-ram.sh` on EC2 (`node-xmr.honest.money`) and `monero-10-signer-ram.sh` on DigitalOcean (`sign-xmr.honest.money`). Each should report `active; private request storage verified in RAM`.
3. Recheck authenticated connectivity to both hosts, then proceed with view-only wallet creation and owner-approved small deposit/withdrawal tests. Keep member Monero access gated until complete.
4. Publish the Sui reader margin only following independent clearance. Verify previously failed epoch-boundary rows manually before any refund.

The delivered auditor copy carries the exact latest commit ID; use that ID to compare against the reviewed baseline.