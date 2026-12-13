# email

- Swap payment notifications use emailSwapPaymentSent with the swap-specific account-change template variant; retain security delivery policy and never imply destination receipt from a send event. Why: account-edit wording and completion claims misdescribe an in-progress swap.

- Transactional email lives in src/lib/email/: React Email templates + registry, SigV4 SES client (ses.server.ts), send/opt-out rules (send.server.ts) and event hooks (events.server.ts); sends are best-effort, deduped via alert_log, and security notices ignore opt-outs. Why: email must never block trading or account actions, and members must always hear about account changes.
- Forgot-which-account reminder: when HME Wallet submit hits a wallet already linked elsewhere (signature already verified), Seeds emails the owning account (account-reminder, once an hour) and the reply never reveals that address. Why: members can recover their account without anyone learning whose wallet it is.
