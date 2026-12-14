# Old all-projects Supabase token: exposure and containment (2026-12-14)

The credential itself is never recorded here. Identifier: the legacy account-wide personal access token created around
2026-08-06 (sha256 prefix of the value: `3810c7350d04`, for matching only).

## What happened
- The token sat in `.claude/mcp.json` (gitignored, mode 600) AND, unknown until today, was exported in plain text from
  `~/.bashrc` (mode 644) as `SUPABASE_ACCESS_TOKEN`, so every shell in the codespace carried it (Claude's included).
- 2026-12-14 ~10:33 UTC: a Claude Code command (`grep -n SUPABASE_ACCESS_TOKEN ~/.bashrc`) printed that line, so the value
  is in ONE Claude Code session transcript (this session). It reaches every project in the account, production included.
- Not exposed elsewhere (checked): never committed (0 hits in 4,279 commits incl. unreachable objects), no other session
  transcript, no shell history, no other file under the home folder or /workspaces.

## Containment (done 2026-12-14)
- `~/.bashrc` export line removed (file otherwise unchanged, syntax checked); `.claude/mcp.json` shredded.
- No script reads it: one resolver `scripts/lib/supabaseTokens.js` + `scripts/lib/with-token.js` (guard test).
- Still in memory: the running Claude Code process (it inherited the variable at start) and its children. Restarting
  Claude Code and closing older terminals clears it; nothing on disk restores it.
- Claude used the token once more after the exposure, read-only, for the log audit below; never again.

## Audit (read-only, production, 2026-12-14 00:00 UTC -> 10:45 UTC)
- postgres_logs since the exposure: only pg_cron jobs and checkpoints. edge_logs / storage / realtime / pgbouncer: only
  Supabase's own `@supabase-infra/mgmt-api` health checks (10:24, 10:30) and one network-bans read at 10:24:05 (the owner
  had the dashboard open). No outside database login, no function call, no unexpected request.
- Limits: Management API calls made WITH a personal token are not in the project's logs (only their effects); the Free
  plan has no organisation audit log and keeps project logs ~1 day. No evidence of misuse, which is not proof of none.

## Revocation (OPEN, urgent)
- No API exists to revoke a personal access token; the Access Tokens page crashes ("n is not a function") in two windows.
  status.supabase.com: all operational.
- Routes, in order: (1) the page in another browser (Chrome) or after a Supabase dashboard update; (2) Supabase support:
  https://supabase.com/dashboard/support/new (ticket text below); (3) if neither works within a day, ask support to
  revoke ALL personal access tokens of the account (staging token then re-created).
- After revocation Claude verifies: the identifier above answers 401 on both projects (the owner pastes nothing: Claude
  never had the value outside this session).

### Support ticket text (owner sends; no value included)
> Subject: Please revoke a personal access token: Access Tokens page crashes
> The Account > Access Tokens page fails with a client-side exception ("n is not a function") in a normal and a private
> window, so I can't revoke a token. One legacy (all-projects) personal access token created around 2026-08-06 was
> exposed and must be revoked today. Please revoke it, or tell me another supported way to do it. Please do NOT revoke
> any token created on or after 2026-12-01 unless I confirm.

## Local copies cleanup (2026-12-14, after the owner revoked the old token + both obsolete staging tokens)

Values never printed or used; fingerprints = first 8 hex of sha256, compared in-process only.

| Where | What | Fingerprint | Identified as | Action |
|---|---|---|---|---|
| `.claude/settings.local.json` | 4 saved "allowed command" rules with a token typed into production-deploy commands | sbp 8bb5b838 | old all-projects token (revoked) | rules deleted |
| session transcript `422c430f-…jsonl` (the exposure session) | 2 occurrences | sbp 8bb5b838 | same, revoked | redacted in place; 654 lines kept, all valid JSON |
| `~/.claude/history.jsonl` (typed-prompt history) | 1 access token | sbp 8ec43f49 | UNIDENTIFIED (not the active staging token, not 8bb5b838) | redacted |
| `~/.claude/history.jsonl` | 1 Supabase secret API key (`sb_secret_…`) | c4c977e5 | UNIDENTIFIED project | redacted |

After: the active staging token (nearby-staging-general-v2) appears in none of 178 transcript/history/settings/profile
files; no token-shaped string (Supabase access/secret, GitHub, Anthropic, AWS) in tracked repository files, command
history, saved permissions, shell profile or any transcript. Not checked: the other active credentials (Cloudflare,
heartbeat, staging.json, live-test account) by exact value (a combined read of those files was refused by the session's
safety check); their pattern scans above found nothing.
Flagged for the owner: 8ec43f49 (an access token; revoked staging tokens are likely, but unconfirmed) and c4c977e5 (a
secret API key; check Supabase > Project Settings > API Keys on BOTH projects and roll any secret key created before
2026-12-14 that is not knowingly in use).

## Production read-only token re-verified + exposed secret key c4c977e5 identified (2026-12-14, later session)

### prod-read token (nearby-prod-readonly-20261214, expires 2027-12-01): ALL CHECKS PASS
- Reach check re-run (`supabase-token-reach.js --role=prod-read`): production GET 200 + SQL 201; staging GET/SQL 403; project
  list + organizations 403; both SQL endpoints run as `supabase_read_only_user` with `transaction_read_only = on`.
- Writes refused, nothing changed (each probe zero-row or an invalid body): UPDATE / INSERT / CREATE TABLE = 25006 read-only
  transaction; `set role postgres` = 42501; Management API writes = 403 missing permission (auth_config_write,
  edge_functions_write, edge_functions_secrets_write, api_gateway_keys_write).
- Secrets refused: edge secrets, API keys (masked + revealed), Auth config, pgsodium, PostgREST config = 403. Vault: the role
  (pg_read_all_data + pg_monitor) can COUNT `vault.decrypted_secrets` and read secret NAMES (`openweather_api_key`,
  `service_role_key`), but decryption is refused (42501 on `_crypto_aead_det_decrypt`), so no value is readable.
  Reads that ARE possible, by design of a read-only DB role: every table incl. `auth.users` (phones/emails) and `private.*`.
- Staging token (nearby-staging-general-v2) re-checked: PASS (staging allowed, production 403).
- Staging connector (MCP `supabase-staging`): works, URL = hxsioiiulubavhogzipo, SQL runs as `supabase_read_only_user`.
- Unidentified access token 8ec43f49: matches neither installed token (prod-read 6fcf14ca, staging 7d6dda25). Its value is
  redacted, so it can't be tested; proof it is inactive = the owner's Account > Access Tokens list showing only known tokens.

### c4c977e5 = a PRODUCTION secret API key
- Source: `~/.claude/history.jsonl` line 543, 2026-08-25 11:53 UTC, a pasted session excerpt in which that key was used as
  `apikey` against `https://enmosvippabmuqslzrox.supabase.co/auth/v1/admin/users` (creating a disposable test user) and written
  to `/tmp/secret_key.txt` (file no longer exists). Not staging: staging's current secret key = 9ed172d8, no staging edge
  secret digest starts with c4c977e5.
- Exact match to production's live key NOT confirmable with the read-only token (API keys 403, vault decryption refused).
  Production has one secret key, named `default`; vault `service_role_key` (created 2026-07-23) holds an `sb_secret_` key.
  Treat the live key as exposed.
- What breaks if the key is rotated:
  - Edge functions read it from `SUPABASE_SECRET_KEYS` via `_shared/supabaseKeys.ts` (`default`, else the first key).
  - send-push, resweep-business-content, screen-business-content, publish-business-logo, moderate-photo and delete-account
    only accept a bearer that EXACTLY equals that key.
  - The database calls functions with vault `service_role_key`, through `_push_outbox_deliver`, `delete_expired_stories`,
    `submit_business_content_resweeps`, `set_premium_status` and the 0443/0468 alert paths (staged).
  - 11 recovered functions read the legacy-named `SUPABASE_SERVICE_ROLE_KEY`: get-online-status, translate-message,
    review-login, setup-review-account, revenuecat-webhook, moderate-chat-image, rehearsal-chat and 4 generate-*. What
    Supabase injects there after a rotation is not documented.
  - No GitHub secret, workflow or local file holds it. The app and website use the publishable key and are unaffected.

### Rotation plan (NOT executed; owner approval needed)
1. Owner: Supabase > production > Project Settings > API Keys. Note each secret key's name and creation date. Create a new
   secret key. The value is never pasted into chat.
2. Backup: a fresh verified encrypted backup is not needed (no data changes). Record the time.
3. Owner, in the SQL editor, two steps back to back:
   (a) delete or revoke the old `default` secret key, so the functions' `SUPABASE_SECRET_KEYS` holds only the new key
       (the helper takes the first key);
   (b) `select vault.update_secret((select id from vault.secrets where name = 'service_role_key'), '<new key>');`
   Between (a) and (b), database -> function calls get 401. The push outbox retries, so pushes are delayed, not lost:
   check the delays in step 4.
4. Claude, read-only: confirm `_push_outbox` rows drain (no growth in failed rows), function logs show no 401/500 for 30
   minutes, one real push arrives on the owner's iPhone, a sweep job runs, and the 11 legacy-named functions answer
   (get-online-status + translate-message test calls as a signed-in test account).
5. Rollback: none for a deleted key. If something breaks, put the new key wherever it is missing (vault / a function
   redeploy). The old key is never restored.
Open question before step 3: Supabase may support several active secret keys with `default` renamed. If so, the safer
order is new key -> vault -> remove old, with no 401 window. Confirm in the dashboard.
