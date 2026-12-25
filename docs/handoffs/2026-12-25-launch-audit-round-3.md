# Developer handoff · launch branch, third audit round

| | |
|---|---|
| Implementation commit | `0b96f7b086e91ba9b33aebea3350c8db64e2f821` |
| Branch | `claude/launch-dec25` |
| Base | `main` at `9a4078ba02bc4d633ecf8261fa904a21a4de8f3f` (unchanged) |
| Previous implementation | `511011d611e896073c8204f86f146e6aab5ec781` |
| Responds to | `docs/audits/seeds-511011d.md` on `auditor/reports` |
| Size | 224 files changed against the base; 36 implementation files changed since the previous implementation |
| Migrations | None new. 0284–0287 are unchanged from `511011d`. |
| Release decision | The owner's. Nothing here is on `main` or deployed. No PIN was reset, no email sent, no switch changed. |

## Responses

| Item | Status | What changed | Evidence |
|---|---|---|---|
| SEEDS-015 | Fixed in code. Not sent, not sandboxed. | Every list the notice uses is read whole by key. The member list must equal a separate count in the database. Any failed or mismatched read is an error that stops both the preview and the send. | `team-reset-readers.test.ts` (new, 14 tests) runs the real reader and the real send against the in-memory provider with a row cap. Seven of them fail on `511011d` and pass here. |
| Early access for the BTC / TSD book | Built. Not run with real coins. | The switch has three states. In early access only early-access accounts may place orders. Starts off. | `btc/pending.test.ts`, `paths/access.test.ts` (new), `paths/paths.test.ts`. |
| Early access for P2P USDC payout | Built. Not run with real coins. | A trade opens only when the buyer and the seller are both allowed. Starts off. | `p2p-mirror.test.ts`, `paths/access.test.ts`. |
| Paid buyer when the switch is turned off | Changed | The switch decides who may open a USDC-payout trade. It is no longer asked at release, at the conversion, or at the restart after a bridge refund. | `p2p-mirror.test.ts`: the restart rule under all three states; source checks that the release and conversion files do not reference the switch. |
| SEEDS-005 note (empty book on error) | Done | A book that can't be read is marked unavailable. The trade page says it is a loading problem, not an empty market. | `market-readers.test.ts`. |
| SEEDS-001, 003, 013, 016 | Unchanged | Staging checks, lending, formatting baseline. | Not done here. |

## SEEDS-015 in detail

The reader in `src/lib/approval-pin/team-reset.server.ts` now makes these reads, each through `collectByKey`:

| Data | How it is read |
|---|---|
| Members of the batch | By `user_id`, a page at a time, then compared with `count: exact` on the same batch. A difference is an error. |
| Who has a PIN again | Only this batch's members are asked about, 100 ids at a time. Unrelated PIN holders are never fetched. |
| Sends of this notice | By campaign `id`. |
| Message lines of those sends | By line `id`, 50 campaigns at a time. |
| Member names | By `id`, 100 at a time. |
| Email addresses | One lookup per member, as before. Any failure other than "no such account" is an error. |

`collectByKey` itself changed: a read now ends only on an empty page. Before, a page shorter than the page size was taken as the end, which is wrong when the data API returns fewer rows than asked for. This applies to every whole read, including the order book and the 24-hour numbers that were closed last round. Cost: one more request per read.

The send (`createCampaign`) has one more check. After lining up the messages it counts them in the database. If the count differs from the number of people, the saved lines are cancelled (status `skipped`) and the admin is told nothing was sent.

The auditor's cases, as run:

| Case | Result |
|---|---|
| 26 affected, one replacement PIN | 25 recipients, 1 left out |
| Same, with 1,000 unrelated PIN holders ahead of the replacement | 25 recipients, 1 left out |
| 1,001 affected, all eligible | 1,001 affected, 1,001 recipients |
| Row cap of 7 with 26 members | 25 recipients, 1 left out |
| A sent and a waiting line past the first 1,000 archive lines | Both left out; a failed line offered again; delivery 1,001 sent, 1 failed, 1 waiting |
| Second page of the member list fails | Error; no campaign and no message saved |
| Failed read of PIN holders, campaigns, messages or names | Error |
| Member list differs from the database count | Error naming both numbers; nothing saved |
| List changes between preview and send | Refused before anything is saved; the new list then sends once; the archive holds exactly the 25 people shown; an immediate repeat finds nobody |

## Early access and trades already under way

**Who is in early access** is decided on the server in the new `src/lib/paths/access.server.ts`: the `beta` role plus admins. A failed lookup lets nobody in.

**BTC / TSD book.** `nativeBtcMarketProblem(earlyAccess, stage)` in `chains.ts`. The member is checked when the order is requested and again when the approved order reaches the book. The public API still reports the market as closed while it is in early access.

**P2P USDC payout.** `p2pMirrorOpenTo` in `p2p-mirror.ts`. A new signed-in list (`listOffersForMe`) shows the USDC version only to an early-access viewer and only on early-access sellers' listings. The public list, the public feed and the public seller page show it only when the path is open to everyone.

**What "off" now does to work in progress.** This replaces the table in my last handoff for these two paths.

| Path | Not yet paid | One side already paid |
|---|---|---|
| P2P USDC payout | The trade can still be paid, cancelled or left to time out. | The seller can release, the team can rule, and the conversion runs. |
| BTC / TSD book | A matched trade that has sent nothing is refused. Both sides keep their coins. | The second payment still goes out. |

The reason for the P2P change: a USDC-payout trade can only be completed through its conversion. The code forbids any other delivery. With the old rule, switching off left a paid buyer with no way to receive anything until the owner switched it back on, and a ruling for the buyer was refused by the same gate.

The stop for the conversion itself is unchanged: when TSD Bridge is paused, the conversion refuses and the buyer waits. A paid buyer's routes are then to wait for the bridge or to open a dispute. I did not build a different payout for that case.

## Found while testing

`mirrorDeliveryAllowed` accepted a USDC delivery on a listing whose seller had not turned the USDC option on, and on listings that were not TSD sell listings. It was never reachable in production because the path has always been off there. It is fixed and tested. I am reporting it because it was in code the earlier rounds reviewed.

## Limits that remain

- Whether a member is in early access is read at the moment of each check. A member removed from the group mid-trade still finishes that trade.
- If the book goes from open back to early access, orders from other members stay on the book. A match with one of them is refused before any payment.
- The public seller page shows the USDC version only when the path is open to everyone, so early-access buyers find it through the main list.
- The limits listed in the previous handoff still apply.

## Test results

| Check | Result |
|---|---|
| `bunx tsc --noEmit -p tsconfig.json` | exit 0 |
| `bunx vite build --mode development` | exit 0 |
| `bun test` (Bun 1.4.4) | 3,255 in 324 files: 3,031 passed, 224 skipped, 0 failed |
| `scripts/run-database-suites.sh` | 15 suites, 183 cases, all passed |
| `scripts/run-database-suites.sh reverse` | 15 suites, 183 cases, all passed |
| Non-formatting lint on the 209 changed TypeScript files | 36 on `main`, 36 here, no new file, rule and message combination |

The database suites ran on PostgreSQL 16.15, each on a database created for that run. Per-suite counts are the same as in the previous handoff. The 224 skips are those 15 suites plus 12 tests in four files that need a full project database; those 12 were not run.

## Not checked

- No page was opened in a signed-in browser. The new banner on the trade page, the P2P list for an early-access member, and the notice warning on the email page are untested on screen.
- No staging run of either new stage with two accounts. No funded trade.
- No mail sandbox. No migration runner.
- The staging checks for SEEDS-001 and SEEDS-016 are still outstanding.

## Open decisions for the owner

1. Confirm removing the dollar limits on swaps and withdrawals.
2. Terms §2.4 title and date.
3. The "much faster" sentence in the PIN notice. It is unchanged and unmeasured.
