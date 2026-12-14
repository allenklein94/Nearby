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
