# Infrastructure automation + access rules (owner, 2026-12-13)

Goal: Claude does routine infrastructure verification and administration; the owner makes product decisions,
approves consequential changes and tests the real experience. The safety boundary is the CREDENTIAL Claude holds,
not a promise: Claude only ever holds read-only credentials by default. A change needs a separate, narrowly scoped
credential the owner issues for that one task (and revokes after). No official integration below offers a
server-side read-only mode except Supabase and GitHub; Cloudflare, RevenueCat and Expo do exactly what their
credential allows.

## 1. What is set up (2026-12-13)

- Cloudflare official API MCP server `https://mcp.cloudflare.com/mcp` registered in Claude Code as
  `cloudflare-readonly`, LOCAL scope (in `~/.claude.json`, never in Git). Auth = a Cloudflare API token read at
  connect time by `~/.claude/helpers/cloudflare-mcp-headers.sh` from `/workspaces/Nearby/.claude/cloudflare-readonly-token`
  (gitignored; the helper refuses unless the file is mode 600). The token is never in a config file, the
  environment, Git, logs or chat. Status until the token exists: "Needs authentication".
- `scripts/infra/cloudflare-readonly-check.js`: GET requests + the GraphQL analytics read only. Checks both
  deletion-record buckets exist, r2.dev off, no custom domain, the 400-day whole-bucket delete rule on production,
  no bucket lock, no CORS, object count/size (never object names); DNS records of thisisnearby.com (names/types);
  the app's Turnstile widget hostnames. Never prints the token or account id.
- Not installed: the Cloudflare Skills plugin (`/plugin marketplace add cloudflare/skills`, then
  `/plugin install cloudflare@cloudflare`). It mostly adds documentation skills and an OAuth-registered copy of the
  same MCP server; OAuth's permissions are picked on a consent screen and are not reviewable afterwards from here.
  Optional; the token route above is the least-privilege setup.

## 2. Owner one-time step: the read-only Cloudflare token

Cloudflare dashboard -> My Profile -> API Tokens -> Create Token -> Custom token. Name `nearby-claude-readonly`.
Permissions (every one READ; nothing marked Edit/Write):

| Scope | Permission |
|---|---|
| Account | Workers R2 Storage: Read |
| Account | Account Analytics: Read (object counts) |
| Account | Account Settings: Read |
| Account | Turnstile: Read |
| Zone (Specific zone: thisisnearby.com) | Zone: Read |
| Zone (Specific zone: thisisnearby.com) | DNS: Read |

Account Resources: include only the Nearby account. TTL: 90 days (renew by repeating this step). Do NOT add
"API Tokens", "Billing", "Memberships" or any Edit permission.

Save it without it touching chat, shell history or logs (codespace terminal; paste at the hidden prompt):

```
( umask 077; f=/workspaces/Nearby/.claude/cloudflare-readonly-token; cd /workspaces/Nearby && git check-ignore -q "$f" && ! git ls-files --error-unmatch "$f" >/dev/null 2>&1 || { echo "STOP: not gitignored"; exit 1; }; install -m 600 /dev/null "$f"; read -rs -p 'Cloudflare read-only token: ' t; echo; printf '%s' "$t" > "$f"; unset t; stat -c 'saved, mode %a' "$f" )
```

Why each part: `umask 077` + `install -m 600` make the file owner-only BEFORE the token is written (tested
2026-12-13: mode 600 at creation; files in /workspaces otherwise default to world-readable); the git checks stop if
the path is not ignored or already tracked; `read -s` keeps the token off the screen and out of shell history;
`printf` is a shell builtin, so the token never appears in a process list. Keep a copy in Bitwarden as
"Nearby Cloudflare read-only (Claude)", then tell Claude.

Claude cannot read the token itself (2026-12-13, tested): `.claude/settings.local.json` (now mode 600) denies
Read/Edit/Write of the file and any Bash command naming it. Only the connect-time helper (prints the header to
Claude Code on stdout, nothing to stderr but a missing-file/mode error) and `cloudflare-readonly-check.js` (never
prints it, redacts it from errors) read it. Residual: Claude Code's own `--debug` logging is outside our control;
do not run Claude Code with `--debug` while this server is configured.

## 3. Access policy (all providers)

| Kind of work | Credential Claude holds | Approval |
|---|---|---|
| Read-only checks (config, permissions, isolation, usage, logs) | standing read-only tokens | none, routine |
| Routine staging work | a STANDING staging credential, only where the provider itself isolates staging from production (separate project/key/IAM user), so the credential cannot reach production | none, routine |
| Staging change where the provider can't isolate staging (Cloudflare: one account; an API token with R2 Edit reaches the production bucket too) | owner issues a short-TTL task token, revoked after; staging R2 objects use the existing bucket-scoped staging S3 key | owner asks for that change |
| Production configuration change, deployment | owner issues a task token, or the existing gated scripts (`deploy.js`) | explicit, per change |
| Credential creation/rotation, billing, plan changes | none: owner does it in the dashboard | owner |
| Destructive operations (delete bucket/zone/records/data) | none | owner, explicit, per item |

Never: unrestricted/admin tokens, Bitwarden vault access, a credential printed or pasted in chat, written to Git,
logs or command lines. A token found to have more permission than listed is reported and not used.

## 4. Other providers: official integrations reviewed (docs read 2026-12-13)

| Provider | Official integration | Recommendation |
|---|---|---|
| Supabase | MCP `https://mcp.supabase.com/mcp`, `read_only=true`, `project_ref=`, `features=` | Optional, STAGING ONLY: `?project_ref=hxsioiiulubavhogzipo&read_only=true&features=database,debugging,docs` with the staging-scoped token via a headers helper. Production stays on the existing gated path (`deploy.js`, ledger, approvals, read-only Management API queries): an MCP must never become a second way to change production. |
| RevenueCat | MCP `https://mcp.revenuecat.ai/mcp`, Bearer API v2 key; read-only = a read-only key (no server flag); has write tools incl. public review replies | Worth adding once the staging project exists: owner creates a READ-ONLY v2 key for the staging project; same headers-helper pattern. Production key later, read-only. |
| AWS | No Rekognition/Comprehend MCP; CloudWatch MCP (local, read-type actions); IAM MCP deprecated | Use the AWS CLI with a separate read-only IAM user (CloudWatch metrics/alarms read, own-policy read). Never the moderation IAM user's keys for checks. Low priority; set up with the staging provider keys (M5). |
| Anthropic | Admin API (`sk-ant-admin`, can manage keys/members); usage + cost analytics endpoints | Do not hand Claude an admin key (it can create keys). Owner sets the spend limit + low-balance alert in the Console (gate M6). Revisit only if a read-only analytics-scoped key becomes available on our plan. |
| GitHub | MCP `https://api.githubcopilot.com/mcp/`, `/readonly`, toolsets | Not needed: the `gh` CLI is already authenticated here and covers it. |
| Expo / EAS | MCP `https://mcp.expo.dev/mcp`, OAuth; can START builds and SUBMIT to stores; no read-only mode found | Do not install: it would bypass the standing rule that builds and submissions are run by the owner. Read-only `eas build:list` etc. via the CLI stays. |
| Bitwarden | — | No integration: secrets go from Bitwarden to a hidden prompt, never through Claude. |

## 4b. Provider plan (owner, 2026-12-13)

| Provider | Plan | Priority |
|---|---|---|
| Cloudflare | Finish the read-only integration (section 2) | High, now |
| Supabase | Staging-only MCP (`project_ref=hxsioiiulubavhogzipo`), staging-scoped token; standing | High, after Cloudflare |
| RevenueCat | Staging project key with restricted permissions; standing | High, after Cloudflare |
| AWS | Staging-only IAM user, restricted policy; standing | High, after Cloudflare |
| Anthropic | Billing + admin stay manual | Kept |
| GitHub | `gh` as is | Done |
| Expo / EAS | Builds + submissions stay the owner's | Kept |

## 5. Status

- Cloudflare: token saved by the owner 2026-12-13 with exactly the six permissions of section 2 (owner verified the
  token summary). Check run the same day: R2 both buckets, 400-day rule, privacy, Turnstile, DNS all PASS (master
  checklist section I). Expiry: **2027-12-13, one year, the owner's deliberate choice** (replaces the 90-day suggestion).
  **Rotation deadline: 2027-11-29** (two weeks early): owner creates the replacement with the same steps, Claude runs the
  check against it, then the old token is deleted. Recorded in the master checklist.
- Scope investigation (2026-12-13; Cloudflare API reference read the same day; GET-only probes, counts only):

| Extra read | Cause | Evidence |
|---|---|---|
| Account members list (1 member) | **Account Settings: Read**. Documented: List Members accepts "SCIM Provisioning, Account Settings Write, Account Settings Read"; the permission covers "account resources, account membership, and account level features". | Docs + probe |
| Workers script list, old + current endpoint (0 items; the account has no Workers) | **Not documented.** List Workers accepts only Workers permissions (Workers Scripts Read/Write, Workers Tail Read, Admin/Editor/Content/Metadata variants); none of our six is listed. Workers subdomain + KV are REFUSED, so it is the list only. | Docs + probe |

  Which of our six permissions answers the Workers list can only be shown by a token WITHOUT one of them (Cloudflare
  publishes no implied-permission map); not tested, the owner asked for no token change. Risk today: none to
  read (0 Workers); the check now FAILS if a Worker ever appears, so this cannot widen silently.
- Minimum permissions actually needed:

| Permission | Needed for | Verdict |
|---|---|---|
| Workers R2 Storage: Read | bucket list + lifecycle, domains, lock, CORS | needed |
| Account Analytics: Read | R2 object counts (GraphQL) | needed for counts (Cloudflare's analytics-token example; not stated for the R2 dataset) |
| Turnstile: Read | widget + hostnames | needed (List Widgets accepts Turnstile Sites Read OR Account Settings Read) |
| Zone: Read, DNS: Read | zone status, records | needed |
| Account Settings: Read | the check script: NOT needed (Turnstile covers widgets) | removable at rotation (script only) |

  Correction (same day, docs read): the MCP's "Insufficient scope: required user:read account:read" is an OAUTH scope
  challenge ("OAuth connections start with baseline user:read and account:read scopes"); Cloudflare documents no
  token-permission mapping for it, and for API tokens says only "the permissions you need" + (account tokens) "Account
  Resources : Read". Most likely cause: Claude Code connected before the token file existed and fell back to OAuth.
  First step = restart Claude Code (or /mcp -> reconnect); no token change is indicated by the evidence.

  Decision for the owner (no change made now): keep the token as is (members readable is the known cost). Retry the MCP
  after a restart; only if it still fails with the token sent, look at the permission it names. At the 2027 rotation,
  optionally create it without Account Settings: Read and re-run the scope probe (shows whether the Workers list came from it).
- Nothing in production was changed by this setup.

## 6. Staging integrations (owner 2026-12-13: one provider at a time; standing access where the provider isolates staging)

| Provider | State | Isolation proof |
|---|---|---|
| Supabase | DONE 2026-12-13: MCP `supabase-staging` registered (local scope), `project_ref=hxsioiiulubavhogzipo&read_only=true&features=database,debugging,docs,development`, header from the existing staging token via `~/.claude/helpers/supabase-staging-mcp-headers.sh` (mode 600 check). Connected. Read-only on purpose: staging WRITES keep going through the scripts (`deploy.js --target=staging`, `reconcile.js`) so the staging ledger and the one-job lock stay true. No new credential. | token: staging 200, production 403 (2026-12-13) |
| RevenueCat | NEXT: walkthrough below | v2 keys belong to one project |
| AWS | after RevenueCat (section 6b) | separate staging IAM user |

### 6a. RevenueCat (owner steps; Free plan, no charge)

1. RevenueCat dashboard -> project picker -> **Create new project** "Nearby Staging". Do NOT touch the production project.
2. In it, **Apps -> + New -> App Store**, name "Nearby Staging", bundle ID `com.allenklein.nearby.staging`. Skip App Store
   Connect credentials (not needed for the customer API test).
3. **Project settings -> API keys -> + New secret API key**, version **V2**, name `nearby-staging-delete-account`.
   Permissions: Customer information -> **Read & write**; everything else **No access**. Copy it, then in the codespace
   terminal: `cd /workspaces/.nearby-verify/wt-p3 && node scripts/staging/provider-secrets.js set revenuecat` and paste at the
   hidden prompt (refuses production's key by digest). Keep a Bitwarden copy "Nearby RevenueCat staging delete key".
4. Second key, V2, name `nearby-claude-staging-readonly`: every section **Read only** (none write). Save it at the hidden prompt:
   ```
   ( umask 077; f=/workspaces/Nearby/.claude/revenuecat-staging-readonly-token; cd /workspaces/Nearby && git check-ignore -q "$f" && ! git ls-files --error-unmatch "$f" >/dev/null 2>&1 || { echo "STOP: not gitignored"; exit 1; }; install -m 600 /dev/null "$f"; read -rs -p 'RevenueCat staging read-only key: ' t; echo; printf '%s' "$t" > "$f"; unset t; stat -c 'saved, mode %a' "$f" )
   ```
5. Tell Claude. Claude then: confirms the read-only key sees ONLY the staging project (`GET /v2/projects`), registers the
   RevenueCat MCP with it (header helper, same pattern), and runs G6 (staging customer created by the API -> staging account
   deleted -> RevenueCat 404 confirms -> retry path), recording the result here and in the master checklist.

### 6b. AWS (after RevenueCat; owner steps)

Isolation is weaker than Supabase/RevenueCat: AWS separates by IAM user, not by project, and production's moderation runs
in the same AWS account. That is acceptable here because both users below can only call stateless "detect" APIs or read:
neither can change anything production uses.

1. **Staging moderation user** (exists only on paper so far): IAM -> Users -> Create `nearby-staging-moderation`, no console
   access, inline policy = `scripts/staging/aws-moderation-iam-policy.json` (3 detect actions, us-east-1). Access key ->
   `cd /workspaces/.nearby-verify/wt-p3 && node scripts/staging/provider-secrets.js set aws` (hidden prompt; refuses
   production's key by digest). This unblocks M5-4/5/6 (Rekognition + Comprehend outage and recovery).
2. **Claude read-only user** `nearby-claude-readonly`: no console access, AWS managed policies `CloudWatchReadOnlyAccess` +
   `AWSBudgetsReadOnlyAccess`, plus inline `iam:GetUser`, `iam:ListUserPolicies`, `iam:GetUserPolicy`,
   `iam:ListAttachedUserPolicies` on `arn:aws:iam::*:user/nearby-*` (lets Claude confirm the moderation users' policies
   never widen). Save its key pair at a hidden prompt into `/workspaces/Nearby/.claude/aws-readonly` (Claude provides the
   exact command when you get there; same pattern as above).
3. **Cost:** detect calls cost cents for a test run; Comprehend toxicity has no free tier. Add Billing -> Budgets: $5/month
   alert (owner approval needed for any spend; the M5 run is about 20 calls).

## 7. Manual tasks that can move to Claude (2026-12-13; each change of access = owner decision)

| Task today | Who | Safe automation | Status |
|---|---|---|---|
| Staging edge function deploys stalled in agent mode (CLI confirmation) | Claude, asked owner | `scripts/staging/functions-deploy.sh` passes `--yes` (the script already refuses production's ref) | DONE 2026-12-13 |
| Infrastructure alerts reach only an admin's phone | - | 20270468 email channel (staging verified) + 20270470 watchdog/infra job monitoring | 0468 staging; 0470 local |
| Is Nearby's own alerting alive? (pg_cron / database down) | nobody | `ops-heartbeat` + `.github/workflows/ops-heartbeat.yml` (free; GitHub emails on failure) | built, INACTIVE: owner merges + sets repo secrets |
| Did the alert email arrive, or only get accepted? | owner inbox | Resend webhook -> `resend-webhook` (signed) -> delivery_event per email | built (0470), owner adds the webhook in Resend (free) |
| Staging sign-in test code renewal (expires weekly) | owner | standing STAGING-only token with Auth-config write (staging is its own project, per section 3) -> `renew-test-otp.js` run by Claude | proposal: owner widens the staging token's scope |
| Encrypted production backup needs the owner's passphrase to CREATE | owner | encrypt to a public key (age/GPG recipient); only DECRYPTION needs the owner's private key | proposal |
| Planned job maintenance created alert noise or was silently left paused | - | `scripts/ops/job-maintenance.js` (<= 24 h, logged, auto-expiry) | built (0470) |
| Read-only checks (Cloudflare, migration status, release status, alert channels) | Claude | already scripted; run at session start | in use |
| TestFlight / App Store status | owner | App Store Connect API key with a read-only role | proposal (owner creates; Expo token stays owner-only) |

## DNS changes through a short-lived task token (owner, 2026-12-13)

Read-only token unchanged. DNS changes go ONLY through `scripts/infra/cloudflare-dns.js` (tests `cloudflareDns.test.js`).

**What the token can and cannot be limited to.** Cloudflare scopes tokens per zone, not per record: a DNS Edit token for
thisisnearby.com can technically edit every record in that zone (apex, www, mail, Resend DKIM). The credential limits are
the zone, the expiry and (optionally) an IP filter. The record-level limits are the script's:
- names allow-list in code (today only `rehearsal.thisisnearby.com`; apex/www/any other name refused; adding a name is a
  reviewed code change, never a flag);
- refuses a token that has no expiry or expires more than 48 h ahead;
- `plan` = full backup of every record (outside Git, mode 600) + the proposed change + an approval code bound to that
  change AND the exact current zone; `apply` refuses without that code or if anything in the zone changed since;
- after applying, every record of every other name must be identical to the backup and the target must match, else the
  target is restored at once and the run fails; `rollback <backup> <name>` with its own code;
- append-only audit table `PRODUCT_AUDIT/evidence/dns-changes.md` (time, action, name, change, code, backup, result; never the token);
- Claude is denied reading or writing the token file (settings.local.json deny rules, 2026-12-13).
Approval is procedural, as with deploy.js: the owner approves the printed change in chat; Claude passes the code. A token
holder could bypass the script with direct API calls; the short expiry bounds that.

**Owner: create the token (Cloudflare dashboard, ~2 min, free)**
My Profile > API Tokens > Create Token > Create Custom Token:
- Name: `nearby-dns-task-YYYYMMDD`
- Permissions: `Zone` / `DNS` / `Edit`, and `Zone` / `Zone` / `Read`. Nothing else (no Account permissions, no Workers,
  no R2, no Turnstile, no API Tokens).
- Zone Resources: Include / Specific zone / `thisisnearby.com`.
- Client IP Address Filtering: leave empty (the codespace has no fixed address).
- TTL: start = now, **end = tomorrow** (the script refuses more than 48 h).
Continue > Create > copy the token, then in a codespace terminal (the value is typed at a hidden prompt, never shown):
`! read -rs T && umask 077 && printf %s "$T" > /workspaces/Nearby/.claude/cloudflare-dns-task-token && unset T && chmod 600 /workspaces/Nearby/.claude/cloudflare-dns-task-token`
After the task: delete the token in Cloudflare (My Profile > API Tokens > ... > Delete) and
`! shred -u /workspaces/Nearby/.claude/cloudflare-dns-task-token`. A new task = a new token.

## GitHub access audit (2026-12-13, owner asked why rehearsal steps were manual)

Tested, nothing changed:
- The only GitHub credential here is the codespace's own `GITHUB_TOKEN` (expires 2026-12-14 11:26 UTC, renewed by Codespaces).
  It READS any public repo (rehearsal repo + its Pages settings: 200) and WRITES only `allenklein94/Nearby`.
  `PUT /repos/allenklein94/nearby-pages-rehearsal/pages` (Enforce HTTPS) = 403 "Resource not accessible by integration";
  the earlier push there = 403. The `permissions` field (admin: true) is the ACCOUNT's rights, not the token's.
- Already automatable with no new credential: Cloudflare DNS changes (task token + `cloudflare-dns.js`), DNS propagation,
  certificates, redirects, 404s (public checks), reading any public repo's Pages state, committing/pushing to Nearby
  (so the cutover merge itself, after approval).
- Not possible with it: any write to another repo (files, Pages on/off, custom domain, Enforce HTTPS), creating or
  deleting a repo. Pages API writes on Nearby itself not tested (that is the production site).

Minimum extra permission (proposal, not created): a fine-grained personal access token per task, same pattern as the DNS
token: Repository access = Only select repositories (the task's repos: today `nearby-pages-rehearsal`; for the cutover,
`Nearby`); permissions: Pages read/write (on/off, custom domain, Enforce HTTPS), Contents read/write (only for a repo other
than Nearby), Administration read/write ONLY when the task deletes a repo, Metadata read (automatic); expiry tomorrow.
Not covered on purpose: creating repos (a fine-grained token needs "All repositories" + Administration for that: too
broad); the owner creates an empty repo in one click when a task needs one.
Rejected alternative: a devcontainer `repositories` grant (lasting; cannot grant Administration, so no delete; owner
declined it 2026-12-13).

Workflow BUILT (owner chose option B, 2026-12-13): `scripts/infra/github-pages.js` mirroring `cloudflare-dns.js`: repo allow-list in
code (production `Nearby` needs its own reviewed entry), refuses a token without an expiry or expiring > 48 h, `plan`
prints the change + an approval code bound to the current Pages state, `apply` refuses without it, verifies after,
`rollback`, append-only `PRODUCT_AUDIT/evidence/github-changes.md`; repo deletion only with its own code naming the repo.
Token file `.claude/github-task-token` (gitignored, mode 600, hidden-prompt save, Claude denied reading it like the
Cloudflare files); owner revokes it after the task.

Built 2026-12-13 (tests `scripts/infra/githubPages.test.js` 18/18 against an in-memory GitHub; mutation checks: removing
the DNS-first rule, the approval check, the production refusal or the read-back each fails tests). Commands: status, plan,
apply, rollback, delete-plan, delete. Reads use the codespace token (checked live: status of the rehearsal repo works,
`allenklein94/Nearby` refused by name). Writes only with the task token: fine-grained (`github_pat_`) and GitHub-reported
expiry <= 48 h, else refused before any write; token redacted from every error. Enforce HTTPS only once GitHub reports the
certificate approved for that domain. Disconnecting a domain or turning Pages off is refused while public DNS (dns.google)
still points the name at github.io or can't be checked. Deletion: separate `ghdel:` code bound to repo id + last push,
only with Pages off, confirmed by a 404, never offered as reversible. Claude denied Read/Edit/Write/Bash on
`.claude/github-task-token` (settings.local.json, 2026-12-13).

Rehearsal token (owner): github.com > Settings > Developer settings > Fine-grained tokens > Generate new token. Name
`nearby-pages-task-YYYYMMDD`; Resource owner allenklein94; Expiration: Custom, tomorrow; Repository access: Only select
repositories > `nearby-pages-rehearsal`; Repository permissions: Pages Read and write, Administration Read and write
(deletion at cleanup only), Metadata Read (automatic); nothing else; no Account permissions. Save at a hidden prompt (same
command shape as the DNS token, file `.claude/github-task-token`). Revoke after cleanup.

Rehearsal cleanup order (owner requirement): 1 Enforce HTTPS (first live test of the script) + checks; 2 remove the
`rehearsal` DNS record (cloudflare-dns.js, own code) and confirm it is gone publicly; 3 Pages off (github-pages.js, own
code; it refuses until step 2 is public); 4 delete the repo (ghdel: code); 5 owner revokes both tokens, files shredded.
