# Class wallet text exports — review note

The class registrants payout sheet is replaced by separate TSD and ETH `.txt` downloads. Each contains only `wallet,amount` data lines, without a header, quotes, names, emails or other columns. TSD uses the TSD receive address and the entered TSD amount (unchanged default 390); ETH uses the EVM receive address and the entered ETH amount (unchanged default 0.006).

Existing confirmed-seat and current-list filters remain. Missing addresses are omitted, and downloads with no eligible addresses are disabled. The ordinary registrant CSV is unchanged. No funds are sent; no server, database, role, payment or access-check changes were made.

Changed code: `src/lib/ignite-admin.ts`, its adjacent tests, and `src/routes/_authenticated/admin.ignite.tsx`.

Verification: 22 focused Bun tests pass; preview build OK. Real signed-in browser verification reached the admin authenticator unlock screen. The download interaction could not be completed without the owner's authenticator confirmation; no protection was bypassed. Tests verify exact TSD/ETH text output and exclusion of unconfirmed or unlinked rows.

Independent review is required before publication.