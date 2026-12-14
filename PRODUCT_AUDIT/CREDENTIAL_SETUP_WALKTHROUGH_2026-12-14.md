# Credential setup: one sitting (owner, 2026-12-14)

Everything you need to do for the credential strategy (`ACCESS_STRATEGY_2026-12-14.md`), grouped so you create each
credential once. Nothing here changes production configuration. The only production-related step is creating a READ-ONLY
token and, at the very end, deleting the old all-projects token after Claude has verified the replacements.

Rules used: powerful write credentials 90 days (expire **2027-03-14**); read-only credentials 1 year (**2027-12-14**);
one-off task tokens get a short expiry so they **expire by themselves** (no separate revoke step).

## The save command (used for every token below)

In a normal terminal in the codespace (not in chat). Replace `FILE` with the file name given in each step. The value is
typed at a hidden prompt, never shown, never in shell history:

```
( umask 077; f=/workspaces/Nearby/.claude/FILE; cd /workspaces/Nearby && git check-ignore -q "$f" && ! git ls-files --error-unmatch "$f" >/dev/null 2>&1 || { echo "STOP: not gitignored"; exit 1; }; read -rs -p 'Token: ' t; echo; printf '%s' "${t//[[:space:]]/}" > "$f"; unset t; chmod 600 "$f"; stat -c 'saved %n mode %a' "$f" )
```

## Part 1: GitHub Actions check (2 min, browser, no token)

The heartbeat workflow is registered and active on `main` (public repo, Actions enabled: Pages builds run), yet it has
never run once, not even a "skipped" run, so the schedule itself is not firing. Claude cannot read the Actions settings
or start a run (403 on both).

1. github.com/allenklein94/Nearby > **Settings > Actions > General**: Actions permissions = "Allow all actions and
   reusable workflows" (or any setting that is not "Disable actions"). Note what it was.
2. **Actions** tab > **ops-heartbeat** in the left list. If a banner says the workflow is disabled, click **Enable workflow**.
3. Click **Run workflow** > branch `main` > **Run workflow**. Tell Claude the result (green, red, or the button missing).

## Part 2: create the credentials (about 15 min)

| # | Where | Name | Settings | Save to (`FILE`) |
|---|---|---|---|---|
| S1 | Supabase > Account > Access Tokens > Generate | `nearby-staging-ops-20261214` | Project: **nearby-staging only**. Read-write: Database, Edge Functions, Secrets. Read: Analytics/Logs, Project (general). **Not** Project Settings, **not** Auth Config. Expiry 2027-03-14 | `staging-access-token` (replaces the current one; the staging MCP keeps using this file) |
| S2 | same | `nearby-staging-auth-20261214` | Project: **nearby-staging only**. Read-write: **Auth Config** and **Project Settings** (Supabase requires both to change sign-in settings). Nothing else. Expiry 2027-03-14. Used ONLY by `renew-test-otp.js`. Project Settings could delete the staging project, so it is kept in its own token that only that one script reads | `staging-auth-token` |
| S3 | same | `nearby-prod-readonly-20261214` | Project: **production (`enmosvippabmuqslzrox`) only**. Only **read** permissions (Database read, Analytics/Logs read, Project read). No write of any kind. Expiry 2027-12-14 | `prod-readonly-token` |
| G1 | github.com > Settings > Developer settings > Fine-grained tokens > Generate | `nearby-actions-20261214` | Owner allenklein94; Only select repositories: `Nearby`; Repository permissions: **Actions: Read and write**, **Administration: Read-only** (to read Actions settings), Metadata read (automatic). Nothing else. Expiry 2027-03-14 | `github-actions-token` |
| G2 | same | `nearby-secrets-20261214` | `Nearby` only; **Secrets: Read and write** only. Expiry **7 days** (2026-12-21): it expires by itself after Claude sets the heartbeat secrets | `github-secrets-token` |
| A1 | App Store Connect > Users and Access > Integrations > App Store Connect API > Team Keys > Generate | `nearby-status-readonly` | Role **Developer** (the lowest role that can read builds and TestFlight; Claude's script only sends GET). Download the `.p8` once; note Key ID + Issuer ID. Apple keys don't expire: rotate yearly | the B4 command in `OWNER_INFRA_WALKTHROUGH_2026-12-14.md` (it saves the key + IDs) |

If Supabase's permission list uses different names than above, pick the closest and tell Claude what you chose: Claude
checks each token's actual reach right after (S1/S2: staging allowed, production refused; S3: production reads allowed,
production writes refused, staging refused).

Optional in the same sitting (only if you want the email work now):
- **Resend staging account** (B3 step 1): create it and add `staging-mail.thisisnearby.com`; tell Claude the DNS records.
- **Second alert recipient** (A3): tell Claude the address (a provider other than thisisnearby.com).
- If you do the Resend step: a **Cloudflare DNS task token** (same steps as the rehearsal) with expiry **tomorrow**, so it
  expires by itself after Claude adds the Resend records.

## Part 3: Claude does (no action from you)

1. Verifies every token's reach (above); a token with more reach than listed is reported and not used.
2. G2: sets `HEARTBEAT_URL_STAGING` + `HEARTBEAT_TOKEN_STAGING`. G1: reads the Actions settings, starts a manual run,
   confirms it passed and that the next scheduled run (every 15 min) passed too.
3. S2: renews the staging test code if needed, then `renew-test-otp.js add-account --user=4bd104f1-4799-44d8-8cb1-a4a4102953f8`
   (dry run first, then apply): your staging admin's own number gets a test code. Account, phone, profile, privileges unchanged.
4. Records the expiry of every credential in a registry file (dates only, no values) and adds a session-start check
   that warns 30 days before any expiry.
5. App Store: runs `appstore-status.js` once.

## Part 4: iPhone (5 min)

1. Read the admin test code in your own terminal (only you see it):
   `python3 -c "import json,glob;print(json.load(open(glob.glob('/workspaces/.nearby-verify/staging-test-otp-4bd104f1.json')[0]))['code'])"`
2. Nearby Staging on the iPhone: sign in with the admin's number (ends in 15) and that code; allow notifications.
3. Claude confirms the push token registered (`admins_with_push = 1`) and sends a test alert: you confirm the push and the email arrived.

## Part 5: retire the old all-projects token (2 min, after Claude says S3 is verified)

Checked 2026-12-14: the old token was **never committed** (0 hits in 4,279 commits on every branch, including unreachable
objects) and in no other file under /workspaces. **CORRECTED later the same day:** it is ALSO exported in plain text from
`~/.bashrc` (mode 644, `SUPABASE_ACCESS_TOKEN`), so every shell in the codespace, Claude's included, carries it; a Claude
command printed that line, so the value is now in ONE session transcript (2026-12-14). Treat it as exposed: revoke it as
soon as the Access Tokens page works, after the replacements below are verified.

1. Supabase > Account > Access Tokens: delete the old token (the one created around 2026-08-06, not one of today's).
2. Claude confirms it now answers 401 on both projects, removes it from `.claude/mcp.json`, and points the six scripts
   that read that file at the right replacement (production reads: S3; staging: S1). Production deploys later use a
   **per-window deploy token** you create when a deploy session starts (each migration still needs its own approval code).

## Cloudflare read-only connection

The token works (direct API checks pass, 2026-12-13); only the MCP connection fails, and it failed again in a fresh
session today, so "restart Claude Code" was not the cause. Cloudflare's MCP asks for OAuth `user:read account:read`, which an
account-owned API token can't carry. Decision proposed: **drop the Cloudflare MCP** and keep using
`scripts/infra/cloudflare-readonly-check.js` (same token, works, covers R2/DNS/Turnstile). No new Cloudflare token.

## Afterwards: what still needs you

Approvals (each migration, publish, DNS/Pages change), rotations (staging tokens + GitHub Actions every 90 days; read-only
yearly; Claude warns 30 days ahead), billing, builds/submissions, phone and browser checks, and destructive actions.

## Update 2026-12-14 afternoon (dashboard down, work done with existing credentials)

The Supabase Access Tokens page crashes ("n is not a function", normal + private window); status.supabase.com = all
systems operational; the Management API has no supported way to list tokens or their expiry (GET /v1/profile needs a
user-scoped token, no token-list endpoint). Nothing was created, revoked or widened.

Done without new credentials:
- Heartbeat: manual run #1 passed (ok:true), matching staging request 10:25:10 UTC GET 200; the one open incident =
  `anthropic` / credentials since 2026-11-19 (no staging key, expected). G2 (secrets token) NOT needed.
- Cloudflare MCP removed (local config); `cloudflare-readonly-check.js` passes every check.
- The six scripts no longer read `.claude/mcp.json`: ONE resolver `scripts/lib/supabaseTokens.js` (role files, mode 600,
  no fallback; guard test fails if any script reads mcp.json again). staging -> `staging-access-token` (verified live:
  logs + provider-secrets status); production READ -> `prod-readonly-token` (supabase-logs, provider-secrets' digest
  check); production WRITE -> `prod-window-token`, created per approved window (both backups: they create a login role
  and reveal the secret key; photo-api-prod-test writes test rows; deploy-sponsored deploys). A read-only token can't
  serve those four, so S3 alone does not let the old token go: backups need a window token at backup time.
- Still on the old token through the environment (`~/.bashrc`): `npm run journeys`, `migration:status`, `deploy.js`,
  `release:status` read `SUPABASE_ACCESS_TOKEN`. After S3 exists Claude checks whether a read-only token may run
  `database/query` (status, read journeys); deploys use the window token.
- Expiry reminders are automatic: `scripts/infra/credential-expiry.json` (dates only) checked by
  `credential-expiry-check.js` at every Claude Code session start (local SessionStart hook) and weekly by
  `.github/workflows/credential-expiry.yml` (fails = GitHub emails the owner; needs main, owner approval).

### Revised plan (replaces Part 2's table where they differ)
- G1 (GitHub Actions token): NOT needed for routine work (Claude reads run results with the codespace's own access; the
  schedule needs no token). Create only if a manual dispatch from Claude becomes necessary.
- S2 (staging auth token) isolation, recommended: keep it OUT of the codespace. Store it as a GitHub Actions repository
  secret and let a scheduled workflow run `renew-test-otp.js` every 10 days (renews the code before its 14-day cap). It
  then never sits in a file any local process can read, and the renewal needs nobody. Fallback: local file + deny rules
  for Claude's tools (same-user processes can still read it: weaker).

### Single checklist of what still needs the owner
1. When the Access Tokens page works: screenshot the list (no values) -> Claude records expiries.
2. S1: keep the current staging token if staging-only with a sane expiry, else create it (90 days).
3. S3: production read-only token (1 year).
4. S2: staging auth token (90 days) -> GitHub Actions secret (recommended) or local file.
5. Revoke: the old all-projects token (exposed) and the 2026-12-14 temporary `nearby-staging-auth-task` if still listed.
6. Approve: remove the `SUPABASE_ACCESS_TOKEN` export from `~/.bashrc`; merge `credential-expiry.yml` to main.
7. App Store Connect read-only API key (Developer role).
8. Resend staging account + domain; Cloudflare DNS task token (expires next day) for its records.
9. Secondary alert email address (not on thisisnearby.com).
10. iPhone: staging admin sign-in + notifications (after S2), Claude confirms push + email.

## 2026-12-14: nearby-staging-general (expires 2027-12-01) checked, NOT swapped in

Saved as `.claude/staging-access-token.new`; `node scripts/infra/supabase-token-reach.js --role=staging --file=...` = FAIL.
Production refused (GET + SQL 403, project list shows nothing): isolation PASS. Staging SQL, edge functions list, logs and
`migration:status --target=staging` work. Missing vs the current token: project read (GET project, health), **Secrets
read** (preflight.js, provider-secrets.js; write needed too for setting secrets), **Auth config read** (preflight.js:
"GET config/auth failed (403)"). It also has two reads the plan did not ask for (database Postgres config, backups):
harmless, but not needed. Next: regenerate with Project read + Secrets read/write + Auth config READ (no Auth write: that
stays in the separate staging auth credential), save over the `.new` file, rerun the check; PASS = swap in, then the
2026-12-19 temporary token may be revoked. The current file stays in use until then.

## 2026-12-14 (later): nearby-staging-general-v2 INSTALLED

Reach check PASS (staging project/health/secrets/Auth config/functions read 200, SQL 201; production GET + SQL 403; no
other project listed). Change-nothing write probes on staging: Auth config PATCH `{}` = 403 (read only, as intended),
secrets POST `[]` = 201 (write allowed). Swapped into `.claude/staging-access-token`. Re-run on it: `migration:status
--target=staging` OK, `preflight.js` runs to the end (same two configuration refusals as the old token: RESEND confirmation
flag + expected web URL digest), staging connector query OK. Registry: 2027-12-01, yearly. Obsolete: the 2026-12-19
temporary staging token and the failed first `nearby-staging-general`; the staging connector is re-tested after they
are revoked. Old all-projects token: owner reports revoked (Claude never uses it, so not re-checked).

## 2026-12-14 (after revocation): v2 conclusively in use

Owner revoked the 2026-12-19 temporary staging token and the failed first `nearby-staging-general`. Re-run on v2 alone:
staging connector query OK (a revoked token would be refused, so the connector is on v2), reach check PASS (production
refused), `migration:status --target=staging` OK, `preflight.js` runs to the end (same two configuration refusals). No
Supabase token variable in the environment. Leftovers found + removed: 4 old "allowed command" rules in
`.claude/settings.local.json` that had a production-deploy token typed into the command (one token, fingerprint
8bb5b838; not the staging token; almost certainly the old all-projects token) and one token string in
`~/.claude/history.jsonl` (prompt history, fingerprint 8ec43f49, a third token) redacted. Neither was used to check.
