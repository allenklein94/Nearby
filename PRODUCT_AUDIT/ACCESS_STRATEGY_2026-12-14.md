# Consolidated access strategy (owner, 2026-12-14)

Goal: the most autonomy for Claude with the least owner involvement, without weakening the production boundary.
Nothing in this document has been applied. No secret value appears here (status codes and file names only).

## 1. Inventory (checked 2026-12-14 ~09:50 UTC, read-only)

| Credential | Where | Reaches | Expiry | Used for | Verdict |
|---|---|---|---|---|---|
| Supabase **account token** (classic, all projects) | `.claude/mcp.json` | **staging 200 AND production 200 (auth config readable on both)** | unknown (not recorded) | production schema queries, `deploy.js`, journeys on prod | **Biggest finding.** Unrestricted, never revoked, reaches everything. The staging-only token rules are weaker than they look while this sits beside them. Replace (section 3). |
| Supabase staging token | `.claude/staging-access-token` | staging 200, production 403 | not recorded | staging MCP (read-only), staging scripts | Good. Keep, record its expiry. |
| Supabase staging **auth-config** token (temporary) | `.claude/staging-auth-token` | (absent: 3rd token revoked today) | — | `renew-test-otp.js` only | Created and revoked three times in 12 days. Make it standing (section 3). |
| Staging heartbeat shared secret | `.claude/staging-heartbeat-token` | staging `ops-heartbeat` only | none (shared secret) | heartbeat workflow | Fine. |
| Staging project keys + DB password | `.claude/staging.json` | staging only | none | staging Auth admin API, SQL | Fine (staging-isolated). |
| Codespace GitHub token | env (`GITHUB_TOKEN`) | writes `Nearby` contents; **403 on Actions secrets, workflow dispatch, Actions settings** | renewed by Codespaces | commits, pushes, reading runs | Can't see or fix the heartbeat. Section 3. |
| Cloudflare read-only token | `.claude/cloudflare-readonly-token` | R2/DNS/Turnstile reads (+ members, Workers list: known extras) | 2027-12-13 | read-only checks | Keep. Its MCP connection currently fails ("Insufficient scope", an OAuth fallback): restart Claude Code / `/mcp` reconnect. |
| Cloudflare DNS task token | `.claude/cloudflare-dns-task-token` | (absent) | per task | `cloudflare-dns.js` | Per batch (production zone, one account). |
| GitHub task token | `.claude/github-task-token` | (absent) | ≤ 48 h by script rule | `github-pages.js` | Per batch (touches the production site). |
| App Store Connect key | `.claude/appstore-readonly-key.p8` | (not created yet, B4) | — | `appstore-status.js` (GET only) | One-time setup, standing. |
| Live test account | `.claude/live-test-account.json` | production (dedicated test account, read-only checks) | — | signed-in API checks | Keep. |
| Staging test sign-in code | `/workspaces/.nearby-verify/staging-test-otp.json` | the fictional test number (bare account, no profile) | code valid to 2026-12-27 | staging sign-in | Works, but it is **not your admin** (section 2). |

## 2. Why today was manual (and the immediate fix)

- The auth-config token was revoked right after renewing the code, before the iPhone sign-in that needed the same
  permission. Rule from now on: **a temporary token is revoked only after its whole batch, including the phone step, is done.**
- Your staging admin account (`4bd104f1…`, phone + email, admin, last sign-in 2026-11-21) uses a reserved fictional
  555-01xx number. Staging has no SMS provider, so that number can only sign in with a test code, and the test list holds
  only the other (no-profile) number. Restoring access = add the admin's own number to the test list. The account itself is
  not touched (same id, phone, profile, privileges).
- Prepared (not run): `renew-test-otp.js add-account --user=<id>` (and `remove-account` to undo). It accepts only a
  confirmed 555-01xx number of an existing staging account, keeps the existing entry and expiry, generates a random code,
  saves it to a mode-600 file outside the repo, never prints it, refuses if production accepts the token, and compares every
  other auth setting after the write. Tests 13/13.
- Needs: a Supabase token with **Auth Config: Read-write + Project Settings: Read-write on `nearby-staging` only**. The
  account token would technically work, but using it for staging would cross the prod/staging separation: not used.

## 3. Target model

Principle: standing credentials wherever the provider isolates staging or the access is read-only; per-batch tokens only
for production-capable writes; owner-only for credentials, billing and destruction. A token is never broader than its
batch, and every batch is written down before the token is created.

| Provider | Standing (set up once, rotated yearly) | Per batch (owner creates once per work session) | Owner only |
|---|---|---|---|
| Supabase staging | **One staging ops token** (`nearby-staging` only; Auth Config RW, Project Settings RW, Database RW, Edge Functions RW, Secrets RW; 1 year). Replaces the separate auth-config token: no more weekly tokens. | — | creating/rotating it |
| Supabase production | **Read-only production token** (`enmosvippabmuqslzrox` only; read-only permissions: to confirm in the dashboard which Supabase offers for SQL reads and logs) for status, ledger and log checks | **Production deploy token** (production only, write permissions `deploy.js` needs; expiry = end of that deploy window). Each migration still needs its own approval code. | deploy approvals |
| Supabase account token | **delete it** once the two above work (it is the only unrestricted credential) | — | deleting it |
| GitHub | **Fine-grained `Nearby`-only token**: Actions RW (dispatch, run logs, settings read), Secrets RW, Metadata; 1 year. Lets Claude set heartbeat secrets, re-run and diagnose workflows. | Pages write (production site), any other repo | repo creation/deletion |
| Cloudflare | Read-only token (exists) | DNS edit token (one account, production zone) | account, billing |
| App Store Connect | Read-only API key (B4) | — | builds stay yours |
| RevenueCat / AWS staging | Staging project key / staging-only IAM user (plan 4b) | production keys | billing |
| Anthropic, Expo/EAS, Bitwarden | none (unchanged) | — | billing, builds, vault |

Considered and not recommended now: a **GitHub App** (auto-minted 1-hour tokens, but needs its own private key stored
here, so it is still one standing secret, with more setup, for one repository); **workload identity / OIDC** (GitHub
Actions → AWS role works and is the right pattern once a workflow needs AWS; Supabase and Cloudflare offer no OIDC token
exchange for their management APIs).

## 4. Automation once the standing tokens exist (no owner step)

- **Session-start credential check** (to build): presence, mode 600, reach (expected allowed/refused projects), and
  expiry warnings 30 days ahead from a non-secret registry of expiry dates you record once at creation.
- Staging test codes renewed automatically when fewer than 5 days remain (14-day cap kept per renewal).
- Heartbeat: Claude sets/rotates its secrets, re-runs it, reads failures.
- Staging deploys, function deploys, provider secrets: already scripted, become fully routine.

## 5. What still needs you, permanently

Creating and rotating credentials (about once a year each), production approvals (each migration, publish, DNS/Pages
change), builds and store submissions, billing, destructive operations, and phone/browser checks.

## 6. One-time setup list (about 15 minutes total, in this order)

1. Supabase staging ops token (section 3), saved over `.claude/staging-access-token`'s replacement file, expiry recorded.
2. Supabase production read-only token; Claude verifies; then you delete the old account token and Claude removes it
   from `.claude/mcp.json`.
3. GitHub fine-grained `Nearby` token (Actions RW + Secrets RW). Claude sets the heartbeat secrets and confirms runs.
4. App Store Connect read-only key (walkthrough B4).

## 7. Permanent rules (owner, 2026-12-14 afternoon; supersede sections 3 and 6 where they differ)

| Routine operation | Credential | Owner involvement |
|---|---|---|
| Staging development + testing | `.claude/staging-access-token` (staging only, 90 days) | none |
| Staging sign-in code renewal | GitHub environment secret `STAGING_AUTH_TOKEN` (`staging-auth`, main only) + `staging-otp-renewal.yml` (Mon + Thu, renews at <= 6 days left) | none |
| Infrastructure health | `ops-heartbeat.yml` (existing repo secrets) every 15 min | none (GitHub emails on failure) |
| Credential expiry | `scripts/infra/credential-expiry.json` (dates only) -> session-start hook + weekly `credential-expiry.yml` | rotate when warned |
| Production diagnostics | `.claude/prod-readonly-token` (read-only, 1 year) | none |
| Production writes (deploy, backup, live write tests) | `.claude/prod-window-token`, created per approved window, short expiry | approval per change |
| Cloudflare checks | `.claude/cloudflare-readonly-token` + `cloudflare-readonly-check.js` (MCP removed) | none |

Rules:
1. One scoped credential per role; never an account-wide token; never a token in a shell profile, MCP config or
   exported environment. Scripts get tokens only via `scripts/lib/supabaseTokens.js` or `npm run with-token`.
2. Reuse before create: a new token needs a demonstrated gap (2026-12-14: GitHub secrets token and GitHub Actions token
   were NOT needed and were not created).
3. The staging auth token (can change sign-in settings and project settings) never sits in the codespace: GitHub
   environment secret only, used by a workflow that runs trusted code from main only and refuses any token production
   accepts.
4. Every credential is entered in the expiry registry at creation, rotation and revocation.
5. Exposure procedure: remove local copies -> audit logs -> revoke -> record (never the value). Example:
   `OLD_TOKEN_EXPOSURE_2026-12-14.md`.
6. GitHub tokens: the codespace's own access reads runs; Actions/secrets tokens only if a concrete task needs them.
