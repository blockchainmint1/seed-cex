# Monero MG1 runtime correction — 2026-11-28

Baseline: `e5a3633`. This supersedes that commit's Monero temporary-folder configuration and paste commands. The Sui correction is unchanged.

## Reproduction on both real hosts

Bobby ran the initial commands, but neither printed success. Read-only diagnostics showed both proxies active and the expected TemporaryFileSystem setting, yet the actual process mount namespace showed `/tmp` on **ext4**, writable by the proxy user. Therefore the initial change did not close MG1. No claim of live RAM protection is justified by configuration alone.

The overlapping `PrivateTmp=true` setup supplied a disk-backed private temporary-folder bind mount over the intended RAM mount on these hosts.

## Targeted correction

- For the **proxy only**, set `PrivateTmp=false` and mount both `/tmp` (64 MiB) and `/var/tmp` (16 MiB) as service-specific tmpfs, mode 0700, owned by its numeric UID/GID, nosuid/nodev/noexec.
- These TemporaryFileSystem mounts are private to the unit's mount namespace: disabling PrivateTmp does **not** expose the host temporary folders; the explicit RAM mounts replace both of them. See systemd.exec TemporaryFileSystem documentation: https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html
- Existing-host drop-in clears prior TemporaryFileSystem entries before adding the two mounts, preventing duplicate old/new mount definitions.
- Preserve proxy MemorySwapMax=0, LimitCORE=0, loopback allowlist, method filters, credentials, and the separate wallet service's PrivateTmp and `/wallets` RAM configuration. No change to signing logic, blockchain data, or wallet files.
- Revised paste blocks restart only the proxy and verify the exact TARGET and FSTYPE of **both** mounts from the actual running gateway namespace. Each must be its own tmpfs and writable as the proxy user. Failure prints STOP rather than silently returning; success prints each mount followed by the role's final RAM-verification line.

## Verification and limits

Tooling tests cover fully wrapped shell syntax without warnings, mount settings for fresh installs and upgrades, ownership, disabling the conflicting proxy setting, and both mount checks. The operator must still run the revised commands on both hosts: this sandbox cannot validate the live hosts' systemd mount namespaces. No keys loaded or coins sent in this task; Monero remains gated.

Results: **25 Python tooling tests passed**, including executing the generated verification section against stubbed ext4, tmpfs and unwritable-folder responses. The reported ext4 state prints STOP and exits nonzero; only both writable tmpfs mounts print final success. This is shell-logic verification, not live systemd verification. Preview harness reports build OK. No app source changed and no manual build/typecheck was run.

The supplied auditor copy records test results and the exact corrective commit. Independent re-review and owner-approved funded testing remain required before general activation. Previously written disk contents, if any key-bearing requests occurred before this correction, are not erased by remounting.