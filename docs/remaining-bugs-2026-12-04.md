# Seeds: remaining-bug review — December 4, 2026

## Scope and result

Bobby requested investigation of the other real bugs, leaving feature requests alone. This batch reviewed nine existing reports. There is one application fix: recovery from a missing HME re-sign-in popup callback in the shared account-security confirmation control. No publication, wallet re-link, paid-seat transfer, money movement, approval reset, role change, or security-rule relaxation was performed.

## Code change: QA #56

- `src/lib/hme-popup.ts` owns the browser popup lifecycle. The callback explicitly carries `popup=1`; HME still receives `prompt=login`.
- Completion messages must come from the opened popup and the same Seeds origin. A message never provides authorization itself.
- Closed popups reject the pending promise, returning control to the existing error/retry UI. A ten-minute deadline bounds a lost callback; listener and timer cleanup happens on every terminal popup path.
- Session-read failures reject instead of becoming unhandled asynchronous errors.
- `src/components/account/StepUp.tsx` always refreshes the existing server security check after the popup attempt, including close/error. Existing server-side freshness, subject timing, identity and factor checks remain unchanged.
- `src/lib/hme-popup.test.ts` covers closure, timeout, blocked popup, wrong source/origin, successful completion once, and rejected session refresh.
- No changes to the public sign-in page, HME ticket redemption, account matching, server functions, database schema, grants, or monetary execution.

The root AGENTS.md is already beyond its prescribed size budget; no existing user-written architecture rules were shortened to add a new note.

## QA data changes

Nine non-internal team comments were saved, one per report, under the verified project-owner admin identity. Each report update has an append-only status event. Read-back confirmed all nine replies and statuses. These are replies visible in the Feedback center, not separate email messages; direct email/Telegram delivery was not attempted or verified.

| Report | Outcome | Finding / next step |
| --- | --- | --- |
| #26 | Ready for retest | Existing P2P Remove listing fix applies; tester asked to try it. No additional listing code changed. |
| #34 | Ready for retest | Telegram trust is now confirmed in the member's records. Their authenticator remains unconfirmed; reply distinguishes those states. No factor was confirmed by the team. |
| #44 | Investigating | View-only wallet link cannot sign. Member must re-link the original wallet through the supported trading-link flow; no key or account was altered. |
| #54 | Investigating | No completed authenticator setup was established from the confirmation records. Clear instructions to finish the Seeds entry and verification; DuckDuckGo-specific failure not reproduced. |
| #56 | Ready for retest | New popup recovery fix; tester asked to try close/retry and a real HME sign-in/PIN setup in the new version. |
| #59 | Investigating | Rejection occurs at authenticator verification before Telegram linking. Asked for the correct Seeds authenticator entry and exact failure if it persists; no bypass. |
| #60 | Verified | Tester already explicitly reported that Both worked and buttons appeared; later approved Both requests corroborate that. No new send-approval change. |
| #62 | Ready for retest | Earlier pool safety-check failures preceded two later completed 10 TSD routes, one to ISK and one to ZCU, with payout references. Asked tester to confirm the original symptom is gone; no old swap resent. |
| #64 | Investigating | Completed route unwraps Ethereum wZCU into native ZCU. Asked whether native ZeroChill balance is missing or wrapped Ethereum balance was expected. Display not independently confirmed. |

## Verification

- 91 focused Bun tests passed, zero failed, across seven files: popup lifecycle, step-up rules, onboarding, Telegram actions, PIN rules/method, QA rules.
- Preview build log: build OK after code changes.
- Chromium reproduced the original pending promise after popup closure, then verified the new helper rejects and permits retry. A real browser same-origin popup message completed the new helper. These were controlled popup checks, not live HME authentication.
- The real signed-in `/account/security` page was opened read-only. The owner's current account did not expose the StepUp action, so the integrated authenticated HME/PIN setup could not be exercised. No private-page screenshot was taken.
- Current HME SSO instructions were fetched from `https://honest.money/api`; documented popup callback and forced-login behavior were checked.
- Nine comment/status database read-backs matched the requested updates.

## Outstanding checks and risks

Independent audit is required before publication. QA #56 still needs the tester's real HME sign-in round trip, especially browser popup isolation. A lost opener or missing callback may still prevent successful sign-in confirmation, but the button no longer waits forever; existing alternative checks stay available. Freshness is always decided by the server.

QA #44/#54/#59/#64 require member follow-up. Other existing money, AI and fee reports remain open for subsequent investigation. This batch makes no assertion that all platform bugs are resolved.