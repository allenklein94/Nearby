# Ops integrations prep (2026-12-13)

No-cost preparation only. Nothing here changes production, buys anything, or starts a build.

## 1. Resend webhook (delivery + bounce events for alert emails)

### What Resend's docs say (read 2026-12-13)
- A webhook is an endpoint URL + a list of event types. **No filter by sending domain, API key or recipient is documented**:
  as far as the docs show, a webhook receives the chosen event types for every email the account sends.
- Each `email.delivered` / `email.bounced` / `email.complained` event carries `to` (recipient addresses), `from`,
  `subject`, `email_id`, `tags`. So a webhook sees who was emailed and the subject line.
- Signed per endpoint (`whsec_...` signing secret, `svix-id` / `svix-timestamp` / `svix-signature` headers, raw body).
  `resend-webhook` already verifies exactly that (`_shared/webhookSignature.js`).

### Isolation (owner's requirement: production email metadata never reaches staging)
Staging and production use the SAME Resend account and the same domain `mail.thisisnearby.com` today (separate API keys only).
A staging webhook on that account would therefore receive production's recipient addresses and subjects once production
sends. The staging function stores nothing for a message id it doesn't know and logs no payload, but the data would still
reach staging infrastructure. That does not meet the requirement.

**Recommendation: a separate Resend account (team) for staging, before production email is switched on.**
- New Resend team `nearby-staging`, own sending subdomain (e.g. `staging-mail.thisisnearby.com`: 3 DNS records, free
  tier), own API key -> staging's `RESEND_API_KEY`; the staging webhook lives only there.
- Production's account then has only a production webhook (later, its own approval) pointing at production.
- Until that split exists: production email stays off (it is today: no Resend secrets on production), and the staging
  webhook may exist on the shared account **only while production sends nothing**. Hard gate added to the production
  email step: "no staging webhook on the production Resend account" (checked in the Resend dashboard, Webhooks list).

### Separate staging Resend account: steps (owner; $0, nothing bought)
1. Sign up at resend.com with a DIFFERENT login (e.g. a `+staging` alias of your email), plan Free. Stop if any screen
   asks for a card or shows a price: tell Claude instead.
2. Domains > Add domain `staging-mail.thisisnearby.com`. Resend shows 3-4 DNS records (DKIM TXT, SPF MX + TXT under `send.`).
   **These are records in the production zone `thisisnearby.com`: adding them needs your separate DNS approval.** They are
   new names only (nothing existing changes); Claude checks with the read-only Cloudflare token that nothing else moved.
3. After "Verified": API Keys > Create (Sending access, this domain only) -> staging's RESEND_API_KEY via
   `! node scripts/staging/provider-secrets.js` (Claude adds a `resend` slot first if it doesn't exist) and EMAIL_FROM
   `Nearby Staging <alerts@staging-mail.thisisnearby.com>`.
4. Webhook on THIS account only (setup below). Then on the production account: delete the old staging API key and confirm
   no webhook points at staging. From then on production's account never sees staging, and the reverse.
Claude then: one staging alert email end to end (sent, delivery event recorded), and production's account shows no staging traffic.

### Setup (owner, ~10 min, on whichever account staging ends up using; no cost)
1. Resend > Webhooks > Add endpoint: URL `https://hxsioiiulubavhogzipo.supabase.co/functions/v1/resend-webhook`.
   Events: `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.complained` (the four the function stores;
   others are answered 200 and ignored).
2. Copy the endpoint's signing secret (`whsec_...`). In a codespace terminal:
   `! cd /workspaces/.nearby-verify/wt-p3 && node scripts/staging/provider-secrets.js set resend-webhook`
   (hidden prompt; staging only; never paste the secret in chat).
3. Tell Claude "webhook secret set".

### Verification (Claude, after step 3)
- Unsigned / wrong-signature POST -> 401; no secret -> 503 (today: 503 `not_configured`, checked 2026-12-13 after deploy).
- Resend dashboard "Send test event" (or a real staging alert email) -> 200; for a real alert email the outbox row gets
  `delivery_event = delivered` + time; a bounce on a test address marks the recipient's `last_bounce_at`.
- A replayed event (same `svix-id`) changes nothing twice.

## 2. AWS staging moderation user + budget (no cost to set up)
Already written: `STAGING_SETUP_CHECKLIST_2026-12-05.md` walkthrough C (IAM user `nearby-staging-moderation`, no
console access, inline policy `scripts/staging/aws-moderation-iam-policy.json` = 3 actions in us-east-1, access key
"Application running outside AWS", then `provider-secrets.js set aws`). Budget, also free: Billing > Budgets > Create >
Monthly cost budget $5 > alert at 80% actual and 100% forecasted > your email. Creating the user, key and budget costs
nothing; AWS charges only when screening runs (Rekognition/Comprehend per call, fractions of a cent on staging volume).
The key is not set on staging yet, so nothing can call AWS from staging.

## 3. RevenueCat staging integration
Already planned: `BUILD90_READINESS_ROUND6_2026-12-06.md` G6 (separate project, sandbox only, never production customers).
Correction to G6 step 3 (2026-12-13): staging builds have in-app purchases switched OFF (`SERVICES.inAppPurchases`;
`purchases.js` never configures RevenueCat there), so the staging app cannot create a RevenueCat customer. Changing that is
app code (Build 90 scope freeze), so the deletion test creates its sandbox customer server-side instead:
1. Owner (free, nothing bought): RevenueCat > New project "Nearby Staging" > add an App Store app with bundle id
   `com.allenklein.nearby.staging` (no App Store Connect key needed for this test) > API keys > Secret key (v1) ->
   `! node scripts/staging/provider-secrets.js set revenuecat` (refuses production's key by digest).
2. Claude: a disposable staging test account; GET `/v1/subscribers/<its id>` with the staging secret key (creates the
   customer); delete-account -> RevenueCat DELETE answers 200 -> recorded pending -> the hourly re-check gets 404 ->
   confirmed. Retry path: one run with a wrong key (401 recorded, still "pending"), restore, next run confirms.
3. Stays OPEN: the subscription warning with a real sandbox subscription (G6 step 4) needs a staging app with purchases on,
   i.e. an app change after Build 90.

## 4. Watchdog blind spots (review 2026-12-13, after M5-7 passed)

| # | Blind spot | Effect | Status / proposal |
|---|---|---|---|
| W1 | Nothing outside the database calls `ops-heartbeat` yet | If pg_cron or the whole database stops, the watchdog and the alert emails stop with it: silence, no alert | `ops-heartbeat` deployed to staging (503 until `HEARTBEAT_TOKEN` is set). Caller already built with 0470: `.github/workflows/ops-heartbeat.yml` (inactive). Activating = set HEARTBEAT_TOKEN on the project + GitHub secrets HEARTBEAT_URL_<TARGET> / HEARTBEAT_TOKEN_<TARGET> + merge (owner approval; GitHub's scheduled runs can be late by minutes). The most important gap |
| W2 | Six jobs only queue an HTTP call (`dispatch_*`: alert emails, memory screening, offer screening retries, deletion records send + reconcile, push receipts) | cron "succeeded" = call queued, not work done; a broken edge function looks healthy to the run check | Partly covered: deletion records (`check-deletion-records`), push receipts, alert emails (outbox `sending` rows). PROPOSAL: a backlog check per dispatch job (oldest pending item past N intervals = `job_ineffective`), same pattern as 0471's effect checks |
| W3 | Effect ("did it really work") checks only for 9 privacy clean-ups | Other clean-ups that catch their own errors can succeed while keeping data | 0471 lists them; extend only where a job can silently skip work |
| W4 | One alert recipient (support@thisisnearby.com) + one provider (Resend) | Resend outage or a mailbox problem = no email; admin push is the other channel, and staging's admin has no push token | Before launch: a second recipient on another provider (personal address) and the admin's phone registered for push |
| W5 | "Sent" = Resend accepted | A bounce is invisible until the webhook (section 1) is live | Section 1 |
| W6 | Stuck in-progress run | Proven locally only (journey `stuck`) | Kept as a local-only result; not forced on staging |
| W7 | Maintenance windows silence `job_missed` for up to 24 h | A forgotten window hides a real stop for a day | Accepted (owner script, logged, capped) |
| W8 | A pause during testing depends on someone resuming it | M5-7: the session never came back; the one-shot safety job resumed it 39 min later | Rule: every test pause creates its safety job at the same time; the safety job is removed once the job is confirmed running (done for M5-7) |
| W9 | A did-it-work check that errors is skipped silently (0471: exception -> skip) | A check broken by a later schema change looks healthy | BUILT as 20270472; LIVE ON STAGING 2026-12-14 01:00:00 UTC (owner A1, deploy.js, ledger: sha 015c4b0e..., commit 16bd1b1c1), NOT on production. Staging post-deploy: job_overdue_count + check_moderation_jobs not executable by anon/authenticated; first scheduled watchdog run after deploy (01:15) succeeded, no check: incident, 0 screening failures in 6 h; journeys on staging watchdogBrokenCheck 6/6, watchdogCoverage 5/5, alertingHardening PASS (logs /workspaces/.nearby-verify/v-infra14; first attempts hit 5-s hook limits and a Management API gateway error when run together, rerun one suite at a time). Live positive detection on staging = the journey's rolled-back version only (a real one needs a cleanup job broken on purpose). Earlier local record: an erroring check = an `effect:<job>` failure. Verified 2026-12-13/14 (v645, at 16bd1b1c1 + guard fix 612b4f740): W9 journey 6/6 with, 6/6 fail without; rollback = pre-0472 schema hash, re-apply identical; neighbouring alert journeys 43/43; replay 596/596; journeys 1826/1826; release-compat 15/15 runtime at all 38 checkpoints 0349 -> 0472; Jest 9358/9358 (the 1 failure = friend-nearby guard needing 0472's count exception, fixed); iOS export clean |

## 5. GitHub Pages rehearsal repo
Claude cannot create the repo: the codespace's GitHub token is limited to `allenklein94/Nearby` (create refused
2026-12-13). The same token most likely cannot push to a new repo either, so Claude creating files there after the owner
makes the repo is not guaranteed. Two ways, neither widening the codespace's standing access by much:
- **A (simplest):** owner creates the empty public repo `nearby-pages-rehearsal` with a README; Claude then tries a push.
  If refused, Claude hands over three ready files to upload in the browser (Add file > Upload files) plus the Pages
  setting (Settings > Pages > Deploy from branch, main, / root).
- **B:** add the rehearsal repo to this codespace's `devcontainer.json` permissions (`contents: write`, `pages: write`
  for that one repo only); GitHub asks the owner to approve on the next codespace rebuild. Then Claude can push and
  configure Pages there. More automation, but it is a lasting grant (remove it after the rehearsal).
Either way the Cloudflare DNS record `rehearsal` (CNAME `allenklein94.github.io`, DNS only) is the owner's: Claude's
Cloudflare token is read-only. Only synthetic files go in the repo.
