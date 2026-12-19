# Every credential still needed, on one page (2026-12-19)

Only rows 1 and 2 may be created before the production key rotation is verified. Values go into a hidden prompt or the provider's own
page, plus Bitwarden. **Never into chat.**

**Save command** (your own terminal, not through Claude). Replace `FILE` with the name in the table:

```
( umask 077; f=/workspaces/Nearby/.claude/FILE; cd /workspaces/Nearby && git check-ignore -q "$f" || { echo "STOP: not ignored by Git"; exit 1; }; install -m 600 /dev/null "$f"; read -rs -p 'Token: ' t; echo; printf '%s' "${t//[[:space:]]/}" > "$f"; unset t; stat -c 'saved, mode %a' "$f" )
```

| # | When | Credential | Scope, exactly | Where it goes | Ends |
|---|---|---|---|---|---|
| 1 | **before 27 Dec** | Supabase token `nearby-staging-auth-20261219` | project `nearby-staging` ONLY; Auth Config read-write + Project Settings read-write; nothing else | file `staging-auth-token` | 7 days; revoke once Claude says "renewed and tested" |
| 2 | any time | Anthropic staging key | staging organization, $10 monthly limit | `node scripts/staging/provider-secrets.js set anthropic` | yearly |
| 3 | after rotation | Cloudflare token `nearby-heartbeat-deploy` | this account only: **Workers Scripts: Edit** + **Workers KV Storage: Edit**. No zone, DNS or R2 | typed by you for `wrangler` (below) | tomorrow's date |
| 4 | after rotation | Resend key `nearby-heartbeat` | **Sending access**, domain `mail.thisisnearby.com` only | Worker secret `RESEND_API_KEY` | yearly |
| 5 | with stage H | Resend key `nearby-production` | Sending access, same domain, separate key | Supabase production secret `RESEND_API_KEY` | yearly |
| 6 | with stage H | Heartbeat password for production | `openssl rand -hex 32` | Supabase production secret `HEARTBEAT_TOKEN` + Worker secret `HEARTBEAT_TOKEN_PROD` (same value) | yearly |
| 7 | each deploy day | Supabase production write token | production only; Database read-write (+ Edge Functions read-write on days with functions) | file `prod-window-token` | 1 day |
| 8 | domain day | GitHub token `nearby-pages-cutover` | only `allenklein94/Nearby`; Pages read-write | as written in `OWNER_INFRA_WALKTHROUGH_2026-12-14.md` | tomorrow's date |
| 9 | after domain + privacy | App Store Connect key | as written in the same walkthrough, step B4 | same | yearly |

## Cloudflare read-only token (F5): one small edit

Checked 2026-12-13: it holds exactly the six read permissions asked for. Two extra things are visible with it: the account member list
(comes with "Account Settings: Read") and an empty list of Workers (not documented by Cloudflare).

To make it smaller: My Profile > API Tokens > `nearby-claude-readonly` > Edit > remove **Account Settings: Read** > save. The token value
stays the same. Then tell Claude "trimmed"; Claude re-runs the check. If it can then no longer find the account, the permission goes
back and stays documented: harmless, read-only. Once the heartbeat Worker exists, the check must be taught that this one Worker is expected
(today it fails as soon as any Worker appears); Claude does that in the same step.

## Heartbeat Worker, staging first (after rotation, about 10 minutes)

You run these in your terminal. Each asks for its value with hidden input:

```
cd /workspaces/.nearby-verify/wt-p3/workers/ops-heartbeat
read -rs -p 'Cloudflare token: ' CLOUDFLARE_API_TOKEN; export CLOUDFLARE_API_TOKEN; echo
npx wrangler@4 kv namespace create HEARTBEAT_STATE
```

Tell Claude the printed `id` (not a secret; it goes into `wrangler.toml`). Then:

```
npx wrangler@4 deploy
npx wrangler@4 secret put HEARTBEAT_URL_STAGING      # https://hxsioiiulubavhogzipo.supabase.co/functions/v1/ops-heartbeat
npx wrangler@4 secret put RESEND_API_KEY             # row 4
npx wrangler@4 secret put ALERT_EMAIL_TO             # support@thisisnearby.com plus one address at another provider, comma between
npx wrangler@4 secret put HEARTBEAT_TOKEN_STAGING < /workspaces/Nearby/.claude/staging-heartbeat-token
unset CLOUDFLARE_API_TOKEN
```

A project is checked only once both its address and its password are there, so nothing runs half set up. Revoke row 3 afterwards. Claude then
deploys 0474 to staging (your approval) and runs the recovery test R1-R6 from the Worker's README. Production = the same two secrets
ending in `_PROD`, in stage H.

## Staging sign-in code (valid to 27 December 23:59 UTC)

After row 1 is saved, tell Claude "staging auth token saved". Claude checks the status, makes a dry run, renews (14 days at most),
compares every other sign-in setting afterwards, signs in once, and tells you to revoke. The automatic renewal is built but not on `main`, so
it can't run yet; putting it there is one workflow file and needs your yes. If the date passes, nothing breaks except staging phone
sign-in, until it is renewed.
