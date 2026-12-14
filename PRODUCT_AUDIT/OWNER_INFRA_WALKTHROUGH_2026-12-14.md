# Owner walkthrough: remaining operational infrastructure (2026-12-14)

One place for every step that genuinely needs you. Everything else was done or prepared by Claude with existing access
(record at the end). Order = priority. Nothing here touches production except where marked, and each production step keeps
its own approval. Every saved credential: gitignored `.claude/`, mode 600, hidden prompt, never in chat/Git/logs;
Claude's tools are denied reading the secret files.

## Part A: approvals in chat (no dashboard)

Status 2026-12-14 ~01:35 UTC: A1 DONE (0472 live on staging, checks pass). A2 DONE (main fe7e7c4a3: workflow made STAGING-only first per the owner's condition, then fast-forward; only `.github/workflows/ops-heartbeat.yml`, `docs/` unchanged; Pages rebuild from main). A3 waits for the address.

| # | What | Claude then |
|---|---|---|
| A1 | 0472 on STAGING: `staging:20270472:015c4b0e86e01404152fea617bb8daa381eeb33f444d72fe23bce28a745fcfcc` (file at commit 16bd1b1c1) | `deploy.js --check` (rolled back) on staging, then the real deploy (migration + ledger row in one transaction), status, watchdog run, broken-check test on staging |
| A2 | Merge `ops/heartbeat-workflow` into main (fast-forward; adds ONLY `.github/workflows/ops-heartbeat.yml`; `docs/` unchanged) | push; the workflow stays inert until A-step B1's secrets exist (each target without both secrets is skipped) |
| A3 | Second alert-email recipient on STAGING: the address (another provider than thisisnearby.com) | `scripts/ops/alert-recipients.js add <address> --target=staging`, then a test alert |

## Part B: steps only you can do

### B1. Heartbeat (W1, highest priority): GitHub Actions secrets, ~3 min
Claude's codespace token gets 403 on Actions secrets (checked 2026-12-14). Staging's side is ready: `HEARTBEAT_TOKEN` is set,
`ops-heartbeat` answers 200 `ok` with that token (checked 00:52 UTC).
1. github.com > Settings > Developer settings > Fine-grained tokens > Generate new token. Name `nearby-secrets-task-YYYYMMDD`;
   Resource owner allenklein94; Expiration: Custom, tomorrow; Repository access: Only select repositories > `Nearby`;
   Repository permissions: **Secrets: Read and write** only (Metadata read is automatic). Generate.
2. Normal bash terminal (the token is typed at a hidden prompt and used only by `gh` in this one command; the heartbeat token
   goes from its file straight to GitHub, never on screen):
   ```
   ( read -rs -p 'GitHub secrets token: ' GH_TOKEN; echo; export GH_TOKEN; cd /workspaces/Nearby && gh secret set HEARTBEAT_URL_STAGING -R allenklein94/Nearby --body 'https://hxsioiiulubavhogzipo.supabase.co/functions/v1/ops-heartbeat' && gh secret set HEARTBEAT_TOKEN_STAGING -R allenklein94/Nearby < .claude/staging-heartbeat-token && gh secret list -R allenklein94/Nearby; unset GH_TOKEN )
   ```
3. Delete the token on GitHub. Tell Claude; Claude checks the next scheduled run (every 15 min) passed.
   Production target (`_PROD` secrets) waits until `ops-heartbeat` exists on production (its own deploy approval).

### B2. Staging sign-in code (expired 2026-12-09) + phone push alerts (W4)
1. Supabase > Account > Access Tokens > new token exactly as `STAGING_AUTH_TOKEN_2026-12-02.md` (project `nearby-staging`
   only; Auth config read + write + project admin write; expiry = end of the staging test period). Save:
   ```
   ( umask 077; f=/workspaces/Nearby/.claude/staging-auth-token; cd /workspaces/Nearby && git check-ignore -q "$f" && ! git ls-files --error-unmatch "$f" >/dev/null 2>&1 || { echo "STOP: not gitignored"; exit 1; }; install -m 600 /dev/null "$f"; read -rs -p 'Staging auth token: ' t; echo; printf '%s' "$t" > "$f"; unset t; stat -c 'saved, mode %a' "$f" )
   ```
   Claude runs `renew-test-otp.js` (status, dry run, then --apply on your OK; every other auth setting compared after).
2. Then on the iPhone, the staging build: sign in as the staging admin, allow notifications. Claude confirms
   `admins_with_push = 1` and sends a test alert (two working channels = the W4 bar).

### B3. Alert-email delivery confirmation (W5)
Today 4 staging alert emails are "accepted, unconfirmed" (no webhook). Recommended order (`OPS_INTEGRATIONS_PREP_2026-12-13.md`
section 1): a separate free staging Resend account first, so a staging webhook never sits on the production account.
1. Resend: new account with a different login, plan Free; add domain `staging-mail.thisisnearby.com`. Tell Claude the
   DNS records Resend shows (names + values are public DNS data). Claude adds those names to `cloudflare-dns.js`'s allow-list
   (reviewed code change) and applies them with a DNS task token (same flow as the rehearsal), instead of you editing Cloudflare.
2. Resend (staging account) > Webhooks > Add endpoint `https://hxsioiiulubavhogzipo.supabase.co/functions/v1/resend-webhook`,
   events delivered + bounced + complained. Copy the signing secret (`whsec_...`), then:
   `cd /workspaces/.nearby-verify/wt-p3 && node scripts/staging/provider-secrets.js set resend-webhook` (hidden prompt).
3. Staging's sending key + EMAIL_FROM move to the staging account (same script). Claude verifies: test event 200, the next
   alert email reaches `delivered`.

### B4. App Store Connect read-only status
1. App Store Connect > Users and Access > Integrations > App Store Connect API > Team Keys > Generate. Name
   `nearby-status-readonly`; the lowest role Apple offers that can read builds (check Apple's role table when creating;
   the script itself only ever sends GET). Download the `.p8` (Apple allows one download) and note the Key ID + Issuer ID.
2. Normal bash terminal, in the codespace (paste the .p8 contents at the hidden prompt, then press Ctrl-D):
   ```
   ( umask 077; d=/workspaces/Nearby/.claude; cd /workspaces/Nearby && git check-ignore -q "$d/appstore-readonly-key.p8" || { echo "STOP: not gitignored"; exit 1; }; read -r -p 'Key ID: ' k; read -r -p 'Issuer ID: ' i; printf '{"keyId":"%s","issuerId":"%s"}' "$k" "$i" > "$d/appstore-readonly.json"; echo 'Paste the .p8, then Ctrl-D:'; stty -echo; cat > "$d/appstore-readonly-key.p8"; stty echo; chmod 600 "$d/appstore-readonly.json" "$d/appstore-readonly-key.p8"; stat -c '%n mode %a' "$d"/appstore-readonly* )
   ```
   Delete the downloaded .p8 from your computer afterwards (Bitwarden copy optional). Claude runs
   `node scripts/infra/appstore-status.js`. Revoke = App Store Connect > the key > Revoke.

### B5. The real domain cutover (when you decide; production)
Runbook: `DOMAIN_CUTOVER_APPROVAL_PACKET_2026-12-13.md`, "Automated cutover runbook". Your parts: approve the merge; one
fine-grained token (`Nearby` only, **Pages: Read and write** only, expiry tomorrow) once the certificate is approved;
approve the `ghprod:` code; a signed-in browser pass on /business/; revoke the token.

## What Claude did / prepared with existing access (2026-12-14)
- Privacy guard: the 0471/0472 exception narrowed from "skip the whole file" to "exactly one aggregate overdue-count
  expression per file"; mutation checks (an extra row read; a per-person select) fail it (e760a33df).
- Cutover automation: production allowed ONLY for Enforce HTTPS on thisisnearby.com (`ghprod:`); deletion, rollback, Pages
  off and source/domain changes refused in code; read-only `verify-cutover`; tests 23/23 + 2 mutation checks (b3e8024e0).
- W2: proposal + draft SQL for the six queue-only jobs (`proposals/W2_DISPATCH_BACKLOG_CHECKS_2026-12-14.md`), not a migration.
- Staging read-only: 0469/0470/0471 already deployed; only 0472 missing; 0353 hash difference = the recorded staging
  correction; one open incident = Anthropic credentials (staging has no key, billing on hold: expected).
- Heartbeat: staging endpoint 200 ok with its token; workflow branch = one file, fast-forward.
- App Store Connect status script + tests 4/4 (9358f4904); Claude denied reading the .p8.
- Alert channels checked: 1 address, 0 admins with push, 4 emails accepted-unconfirmed.
