# Bobby's Monero preparation test — 2026-11-28

Baseline: `d21a481`. Owner requested his personal Monero test after confirming private writable /tmp and /var/tmp RAM mounts on both hosts.

## Findings and targeted fix

- Bobby's XMR watch row was pending, tries 0, no balance or scan. Signed-in Deposit → XMR showed unavailable while the watch wallet was being prepared.
- Ran the existing authenticated `/api/public/jobs/monero` once in the preview, using its configured job credential without printing it. It returned registered 0/scanned 0. All eight pending watch rows recorded the same error: `XMR addresses are built from two keys — use cardano.ts / monero.ts`.
- `withPocketKey` routed the reduced XMR spend key through generic secp256k1 `addressFor`. The linked address derivation already correctly used Monero's two public keys; the unlock-time ownership check did not.
- Added `moneroAddressFromSeedKey` in the existing Monero key module: derives spend/view public keys from raw or reduced 32-byte input and wipes its derived spend/view secret copies in finally. It does not wipe the caller's input (the surrounding `withPocketKey` owns and wipes that).
- Shared `addressOfKey` now branches XMR to that helper. Both scheduled view-key preparation and cold signing use `withPocketKey`, so both get the corrected ownership proof. No key format, address, link, approval, signing, fee, broadcast or permission change.

## Real test outcome

- Ran the existing job again after regression tests. It reported registered 1/scanned 0. The sole new ready row was Bobby's; the other seven remained pending with their earlier recorded errors.
- Bobby's view-only watch wallet exists. Its first refresh timed out; stored balance/unlocked amounts and scan timestamp remain null. Restore height is 0, so it is attempting a full historical wallet scan. Do not describe this as a successful balance check or funded test.
- Signed-in desktop read-back showed Bobby / HME mineTXC and enabled Copy address on the XMR deposit page. This reflects the existing status-ready gate, not proof of completed scanning. No deposit was instructed during this session. Full first-scan troubleshooting remains open.
- The job performs the existing audited scheduled KMS unlock to derive only the view key. No spend key was sent to the watcher, no signer RPC was called, no coins were sent. Neither job call bypassed its authentication or database lease. This job is global, not owner-filtered; its first run attempted eight pending viewing wallets. No further global runs were made after the owner's scan timeout.

## Checks

- Full Bun suite: **1,753 passed**, 144 files, zero failures.
- Focused Monero/chain tests: **27 passed**, including fixed pocket-1106 reference, different pocket refusal, malformed/zero keys and caller-input preservation.
- Preview harness: build OK at 2026-11-28T18:46:00Z.
- Signed-in UI verified before and after registration. No withdrawal was requested and no email/2FA/Telegram approval was bypassed.

## Remaining steps

1. Independent review of this ownership-check change and `d21a481` RAM configuration (the received report reviewed only `e5a3633`).
2. Complete Bobby's historical watch scan and read balance through the UI. Restore height 0 and refresh timeout are not fixed in this patch.
3. Identify Bobby's old wallet/device privately; a different historical Monero wallet is not the same as his pocket-1106 address. Never collect recovery words, spend keys, wallet files, or passwords in chat.
4. Owner-funded small deposit, ten-block unlock, then normal email + fresh 2FA + Telegram-approved withdrawal after clearance. Check signer RAM wallet cleanup afterwards. No Seeds XMR purchase route currently exists in the implemented THORChain/Maya/Relay/pool routes.

Latest commit ID is attached in the delivered copy. No publication occurred.