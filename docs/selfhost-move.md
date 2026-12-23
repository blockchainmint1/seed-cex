# Moving Seeds to its own server

Seeds moves from Lovable hosting to the `seeds` server (34.193.171.184) using the
`blockchainmint1/selfhost` toolkit: its own database, sign-in service, file storage and
Node server behind one HTTPS proxy. The address stays `seeds.honest.money`.

The same code runs in both places. Nothing below changes how the Lovable copy behaves;
each self-hosted behaviour switches on only when its setting is present.

## What the code does differently when self-hosted

| Area | On Lovable | Self-hosted | Switch |
|---|---|---|---|
| Telegram | Lovable connector gateway | Telegram directly | `TELEGRAM_BOT_TOKEN` (the bot's token from BotFather) |
| AI write-ups, outreach drafts, Brain | Lovable AI gateway | OpenAI and Google directly | no `LOVABLE_API_KEY`; set `OPENAI_API_KEY` and `GEMINI_API_KEY` |
| Visitor address (rate limits, API-key IP lists) | platform headers | only the header the proxy writes | `SEEDS_CLIENT_IP_HEADER=x-forwarded-for` |
| `/mcp` sign-in address | `<project>.supabase.co` | the site's own `/auth/v1` | automatic |
| Seeds AI daily job steps | step named in the request body | one address per step | automatic |

`SEEDS_CLIENT_IP_HEADER` must be set on the server. Without it a visitor could send their
own `cf-connecting-ip` header and so dodge per-connection limits and API-key IP lists.
It is not a secret, but it is set the same way (`bin/secret seeds SEEDS_CLIENT_IP_HEADER`).

Not verified against the live services (no keys here): the direct OpenAI and Google
calls. They use the same request and reply shapes the gateway passes through. Brain's
"meaning search" compares new search vectors with stored ones; if results look wrong
after the move, re-index the conversations.

## Known gaps

- **AI-assistant connections (`/mcp`)** need the sign-in service's OAuth server, which the
  toolkit does not switch on yet. Until it does, `/mcp` answers but nobody can connect.
- **Privacy page** still names Lovable as host and analytics provider. Update the wording
  when the move is final.
- **Visitor country** on `/stats` came from a Cloudflare header and will be empty.

## Secrets

List what the code reads and what is already set:

```bash
cd ~/selfhost && bin/secret seeds --scan ~/src/seeds
```

The scan cannot see names the code builds at run time. Check these by hand:
`SEEDS_LOCK_KMS_KEY_TXC` `SEEDS_LOCK_KMS_KEY_ISK` `SEEDS_GAS_KMS_KEY_ETH` `SEEDS_GIFT_KMS_KEY_TXC`
`SEEDS_VAULT_KMS_KEY` `MONERO_WALLET_RPC_URL` `MONERO_WALLET_RPC_TOKEN` `MONERO_SIGNER_RPC_URL`
`MONERO_SIGNER_RPC_TOKEN`, and the wrapped-coin bridge secrets named in `src/lib/wrapped-route/`.

These must be the exact values Lovable has today. A different value locks members out of
something that already exists:

| Name | What breaks if it differs |
|---|---|
| `SEEDS_KMS_ACCESS_KEY_ID` `SEEDS_KMS_SECRET_ACCESS_KEY` `SEEDS_KMS_REGION` `SEEDS_POCKET_KMS_KEY` | stored trading-pocket keys cannot be opened |
| `SEEDS_DELEGATION_KEY` | older stored keys not yet re-locked to KMS cannot be opened |
| `SEEDS_LOCK_MASTER` | Seeds' half of locked trading balances |
| `SEEDS_APPROVAL_PIN_SECRET` | members' approval PINs stop matching |
| `SEEDS_VAULT_REQUEST_SIGNING_SEED` | wallet requests are no longer recognised |
| `MONERO_WALLET_FILE_SECRET` | members' Monero watch wallets cannot be opened |
| `EMAIL_LINK_SECRET` | links in emails already sent stop working |
| `NECTARPAY_WEBHOOK_SECRET` `TSD_BRIDGE_WEBHOOK_SECRET` | payment and bridge notices are refused |

Lovable does not show stored secrets. Any of these that exist only inside Lovable must be
recovered or replaced by a planned re-key before cutover. Never share them between apps.

Not needed any more: `LOVABLE_API_KEY`, `TELEGRAM_API_KEY`.

## Files

Six storage buckets, all private (the app hands out short-lived links):
`brain-conversations` `ignite-media` `p2p-receipts` `qa-attachments` `seeds-creatives` `token-icons`.
They are not in the database export; copy them with `bin/files seeds put <bucket> <folder>`.

Images uploaded in the Lovable editor (served at `/__l5e/...`):

```bash
cd ~/selfhost && bin/fetch-assets seeds ~/src/seeds https://seeds.honest.money
```

## Timed jobs

All use the default credential (`LOVABLE_CRON_SECRET`, created by `bin/job`).

| Schedule (UTC) | Address |
|---|---|
| `* * * * *` | `/api/public/jobs/deposits` |
| `* * * * *` | `/api/public/jobs/send-approvals` |
| `* * * * *` | `/api/public/jobs/tsd-routes` |
| `* * * * *` | `/api/public/jobs/ai-daily-check` |
| `*/5 * * * *` | `/api/public/jobs/market-snapshot` |
| `*/5 * * * *` | `/api/public/jobs/loans` |
| `0 * * * *` | `/api/public/jobs/balance-snapshot` |
| `1 0 * * *` | `/api/public/jobs/ai-daily` |
| `4 0 * * *` | `/api/public/jobs/ai-daily-ingest` |
| Mondays, time as on Lovable | `/api/public/email/weekly` |
| as on Lovable | `/api/public/jobs/monero` |
| as on Lovable | `/api/public/jobs/pulse-withdrawals` |

`/api/public/jobs/txc-gifts` stays unscheduled (waiting for funding and review).
Take the three "as on Lovable" schedules from the live schedule list before cutover.
After loading the database, list jobs stored inside it and remove any that call a web
address, since they carry the old address and credential:

```bash
cd ~/selfhost && docker compose --env-file apps/seeds/.env -f stack/compose.yml exec db psql -U supabase_admin -d postgres -c "select jobname, schedule, command from cron.job"
```

`site-page-views-prune` runs inside the database and stays.

**Do not add any job during rehearsal.** The jobs send coins. They go on only at cutover,
after Lovable's schedules are off.

## Rehearsal (test address, no members, no coins)

Purpose: prove the build, the database structure, the proxy and sign-in, on an empty database.
Sign-in works once `seeds-aws.honest.money` is on Honest.Money's allowed return list and
`HME_ECOSYSTEM` is set on the server (`bin/secret seeds HME_ECOSYSTEM`). No key-holding
secret is entered, no timed job is added, and no wallet is linked here: wallet links are
bound to `seeds.honest.money`.

First point a DNS A record for `seeds-aws.honest.money` at 34.193.171.184 (DNS only, not proxied).

```bash
git clone -b claude/selfhost-migration https://github.com/blockchainmint1/seeds ~/src/seeds
```

```bash
cd ~/selfhost && bin/new-app seeds seeds-aws.honest.money --storage --web ~/src/seeds
```

```bash
bin/migrate seeds ~/src/seeds
```

```bash
bin/secret seeds SEEDS_CLIENT_IP_HEADER
```

(type `x-forwarded-for`)

```bash
bin/up seeds && bin/status
```

Check: the homepage, `/markets`, `/how-it-works`, `/api` and `/sitemap.xml` open.

## Cutover

Seeds holds keys that can send members' coins, so two live copies must never run jobs at
the same time. Order matters.

1. A day ahead: lower the DNS TTL for `seeds.honest.money` to 60 seconds. If the record is
   proxied through Cloudflare, set it to DNS only.
2. Enter every secret (`bin/secret seeds --fill ~/src/seeds`), including `TELEGRAM_BOT_TOKEN`.
3. Announce a maintenance window. **Switch off every schedule on Lovable** and confirm no
   swap, withdrawal or settlement is mid-flight.
4. Export the database from Lovable and copy the six buckets.
5. On the server: remove the rehearsal database, then load the export.
   If the repo's migration files do not replay cleanly, take the structure from the export instead
   (`pg_restore --schema-only --no-owner --schema=public` into `supabase/schema.sql`, then
   `bin/migrate seeds ~/src/seeds --baseline`) before loading the rows.

   ```bash
   bin/restore seeds ~/exports/seeds.backup --data
   ```

   ```bash
   bin/migrate seeds ~/src/seeds --mark-applied
   ```

6. Switch to the real address and rebuild:

   ```bash
   sed -i 's/^DOMAIN=.*/DOMAIN=seeds.honest.money/' apps/seeds/.env && bin/up seeds
   ```

7. Point the DNS A record at 34.193.171.184, wait about two minutes, then run `bin/routes` so the certificate request does not fail. Remove the address from Lovable only after DNS has moved.
8. Re-point Telegram at the new server, from inside the app so the token is never typed:

   ```bash
   docker exec -i seeds-web-1 node -e 'const c=require("crypto");const t=process.env.TELEGRAM_BOT_TOKEN;const s=c.createHash("sha256").update("telegram-webhook:"+t).digest("base64url");fetch("https://api.telegram.org/bot"+t+"/setWebhook",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({url:"https://seeds.honest.money/api/public/telegram/webhook",secret_token:s})}).then(r=>r.json()).then(j=>console.log(j.ok,j.description))'
   ```

   Buttons in Telegram messages sent before the move stop working; members get fresh ones.
9. Sign in as a member: balances, a linked pocket, 2FA, a Telegram test alert, an admin page.
10. Add the timed jobs with `bin/job seeds add`, one at a time, watching `bin/job seeds list`.
11. Schedule backups (`bin/backup`) and store a copy of `apps/seeds/.env` somewhere safe.

Rolling back before step 10 is pointing DNS back at Lovable and switching its schedules on
again. After step 10 the new database is the record; going back would need its data
exported to Lovable first.
