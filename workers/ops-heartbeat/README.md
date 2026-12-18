# nearby-ops-heartbeat (Cloudflare Worker). BUILT + TESTED, NOT DEPLOYED.

Why: the GitHub Actions heartbeat (`.github/workflows/ops-heartbeat.yml`, `*/15`) ran 10 times in 3.4 days (longest gap
17.5 h; GitHub drops scheduled runs under load). This Worker runs every 5 minutes on a Cloudflare cron trigger.

Two-way watch:
- Worker -> database: calls each project's `ops-heartbeat` edge function; two failed/unhealthy answers in a row = one alert
  email (Resend), a reminder every 24 h, one recovery email. A failed email is retried on the next run.
- Database -> Worker: migration 20270474 records every heartbeat call; no call for 20 minutes = the database's own incident
  "job:external-heartbeat" (push to admins + alert email), closed when calls resume. Silent until the first call ever.
- GitHub's sparse schedule stays as a third, independent backstop.

## Credentials (minimum)
| Credential | Scope | Who creates |
|---|---|---|
| Cloudflare deploy | Short-lived account token: Workers Scripts Edit + Workers KV Storage Edit, this account only; revoke after deploy | owner |
| `RESEND_API_KEY` (Worker secret) | NEW Resend key, **Sending access only**, domain `mail.thisisnearby.com` (separate from Supabase's, so either can be revoked alone) | owner |
| `HEARTBEAT_TOKEN_<T>` | same random value as the project's `HEARTBEAT_TOKEN` secret (>= 32 chars), one per project | owner |
| `HEARTBEAT_URL_<T>` | `https://<ref>.supabase.co/functions/v1/ops-heartbeat` | owner |
| `ALERT_EMAIL_TO` | comma list, e.g. support@ + a backup address | owner |

The Worker has no HTTP address (`workers_dev = false`, no routes); nothing can call it.

## Setup (after the production key rotation is verified; staging first)
1. `npx wrangler kv namespace create HEARTBEAT_STATE` -> put the id in `wrangler.toml`.
2. Secrets: `npx wrangler secret put HEARTBEAT_URL_STAGING` (and TOKEN, RESEND_API_KEY, ALERT_EMAIL_TO).
3. Staging project: set `HEARTBEAT_TOKEN`, deploy 20270474 to staging (its own approval).
4. `npx wrangler deploy`. Confirm in the dashboard: Cron Triggers `*/5 * * * *`, Settings > Domains & Routes empty.
5. Production: later, with 20270474 in its number order; add `HEARTBEAT_*_PROD` secrets then.

## Recovery test on staging (after setup)
| # | Do | Expect |
|---|---|---|
| R1 | wait 15 min | Worker logs ok every 5 min; `private.external_heartbeat.last_seen_at` fresh |
| R2 | change the Worker's `HEARTBEAT_TOKEN_STAGING` to a wrong value | 2nd run (<= 10 min): "Staging heartbeat is failing" email listing "refused the Worker's token" |
| R3 | restore it | next run: "healthy again" email |
| R4 | `wrangler triggers` / dashboard: remove the cron trigger (Worker silent) | after 20 min the DATABASE emails "Outside heartbeat check (Cloudflare) is failing" |
| R5 | restore the cron trigger | DB recovery email within ~6 min |
| R6 | block the Resend key (revoke + recreate) during R2 | open email arrives on the first run after the key works again |

Local tests: `npx jest workers/ops-heartbeat` (14, fake network + KV); real Workers runtime:
`npx wrangler@4 dev --test-scheduled` + `curl 'http://127.0.0.1:8787/__scheduled?cron=*/5+*+*+*+*'` (2026-12-18, against
staging with a dummy token: first run 401 quiet, second run "open", email skipped without a key, root URL 404).
