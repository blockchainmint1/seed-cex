# Seeds: "Move this wallet's link to my account" — auditor note (2026-12-02)

Scope: `POST /api/public/hme-link/submit` accepts HME Wallet's move request (HME Wallet commit 256efabd).

- Move is honoured only when `move_link === true` AND the verified identity-key signature (m/44'/696969'/0'/0/0) covers a message containing `Move-Link: End this wallet's link with any other account on this site and link it to this one.` (added after `Payload-SHA256:`; matches HME Wallet `buildDelegateMessage`). Otherwise the old refusal + reminder email is unchanged.
- All existing checks (challenge, paths, xpubs, replaceProblem, payload/xprv match) run before anything changes.
- Refused (no side effects) when: wallet moved in last 24h; old account has a non-terminal swap (dex/two-step/relay/wrapped chain), trade, P2P deal, loan, or withdrawal.
- Then: challenge burned; old account's active link for this identity revoked with `revoked_by = "moved"`, key ciphertext nulled (history row kept); its pending proposals expired, pending send approvals cancelled, open/partial orders cancelled with their order approvals ended; new link inserted as a fresh link (fresh created_at → withdrawal link-age rules apply).
- Both owners warned by email and Telegram regardless of alert settings.
- Files: src/lib/move-link-rules.ts (+ test), src/lib/move-link.server.ts, src/lib/hme-link.server.ts (delegateMessage moveLink), src/routes/api/public/hme-link/submit.ts.
- Accepted trade-off (owner decision): a seed holder can cut the old account off from the wallet; the seed already controls the coins.
- Not tested end-to-end with a real wallet yet.
