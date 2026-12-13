# Production readiness: preparation pack (owner request, 2026-12-13)

Branch `post-b89/website-fixes`. Nothing in this document changes production, spends money, publishes anything or starts a
build. Each item says who does it: **CLAUDE** (can be done here, no approval needed), **OWNER** (your accounts or your
hands), **APPROVAL** (a separate explicit approval before it happens).

Production database: 0349. Staging: through 0467, deletion mirroring ON and verified (12 records, reconcile 12/0, recovery +
repeat runs, hourly check passes, bucket 13 objects confirmed by you).

---

## 1. Production Cloudflare R2 deletion-record bucket (OWNER now; turning it on = APPROVAL later)

Same Cloudflare account as staging is fine (R2 is already enabled there, so no new checkout). The production bucket, key and
encryption key must each be new and separate from staging's.

1. Cloudflare dashboard -> R2 -> **Create bucket**: name `nearby-deletion-records-prod`, location Automatic, storage class
   **Standard**. Do NOT enable public access, do NOT connect an `r2.dev` URL or a custom domain.
2. Bucket -> Settings -> **Object lifecycle rules** -> Add rule: whole bucket (no prefix), **delete objects 400 days after
   upload**. No other rule. Do NOT turn on bucket lock (it would block withdrawing an entry when a deletion fails before
   anything was deleted).
3. R2 -> **Manage R2 API tokens** -> Create API token: name `nearby-deletion-records-prod`, permission **Object Read & Write**,
   **Apply to specific buckets only** -> `nearby-deletion-records-prod` only. TTL: none (it is an operational key).
   Copy the Access Key ID, Secret Access Key and the S3 endpoint (`https://<account-id>.r2.cloudflarestorage.com`) into a new
   Bitwarden item **"Nearby PRODUCTION deletion record store"**. Never into chat, a file, or this codespace.
4. Encryption key, on your own computer (not this codespace): `openssl rand -base64 32` -> Bitwarden item **"Nearby
   PRODUCTION deletion record key"**. It must differ from the staging key. A restore after losing the Supabase project needs
   this key; without it the bucket's entries can't be matched.
5. Stop there. Nothing reads these values until the production deploy session.

Later, each its own approval, in this order: 0466 then 0467 in the same session (0466 alone can't reconcile) -> deploy
`mirror-deletions` from the same commit -> set the six secrets on production (a production version of `provider-secrets.js
set deletion-record`, input hidden, refusing staging's key by digest: NOT written yet, built when you approve the deploy
plan) -> scope check (production bucket 200, other buckets 403) -> switch on (`function_url`) -> one controlled deletion of a
dedicated test account seen in the bucket -> reconcile N/0 -> hourly check passes.

Cost: inside R2's free allowance (about 100 bytes and 3 requests per deleted account, one daily list).

---

## 2. RevenueCat staging project (OWNER setup; the test itself = CLAUDE)

**Correction to the earlier test plan (G6):** staging builds never configure RevenueCat at all (`SERVICES.inAppPurchases` is
off for staging, tested in `environments.test.js`), so "open the paywall in the staging app to create the customer" can't
work, by design. The deletion test instead creates the RevenueCat customer through RevenueCat's own API, then deletes the
staging account.

Your steps (free plan, no purchase):
1. app.revenuecat.com -> **+ New project** -> name `Nearby Staging`. Never use or change the production project.
2. In that project: **Apps** -> add an **App Store** app, bundle ID `com.allenklein.nearby.staging`. No App Store Connect
   key or shared secret is needed for this test (no purchases).
3. Project settings -> **API keys** -> create (or copy) the **secret** key (`sk_...`). Do not copy the public `appl_` key
   anywhere.
4. In this codespace run `node scripts/staging/provider-secrets.js set revenuecat` and paste the key when asked (input is
   hidden; it refuses production's key by digest). Tell me when done; never paste it in chat.

Then CLAUDE runs (staging only):
- A small helper (to be added: reads the staging key from a hidden prompt you type, or runs as a staging-only function) asks
  RevenueCat for subscriber `<staging test account id>`, which creates the customer.
- Delete that staging account -> expect RevenueCat 200 (queued) -> recorded "pending" -> the hourly re-check gets 404 ->
  "confirmed".
- Retry: one run with a deliberately wrong key (401 recorded, account still told "pending"), key restored, next hourly run
  confirms.
- Not testable on staging: the subscription warning after a real sandbox purchase (staging never buys). That check runs on a
  production TestFlight build with a sandbox tester (no money); decision for you whether to include it before launch.

---

## 3. Account recovery (0375): decisions outstanding

0375 is built, revised in place and locally verified (2026-11-01); never deployed. What it does, briefly: a phone-number
change needs a session at least 7 days old plus a fresh code to the current number; account deletion needs the same code and
is delayed 7 days only when the session is new AND the account had a takeover signal; support can place a 14-day hold (max 42
per incident) and recover an account with independent evidence. The decisions:

| # | Decision | Recommendation | Why |
|---|---|---|---|
| R1 | Accept the revised design + numbers (session 7 d, hold 14 d / 42 d cap, deletion delay 7 d only on signal) | **Approve as built** | Verified on real Auth v2.197.0 (27/27) + journeys; numbers match Apple's "reasonable time, told the date" rule |
| R2 | Support address for recovery requests | **support@thisisnearby.com** | Already forwards (domain set up 2026-11-18); one address for the runbook, Privacy Policy and App Store |
| R3 | Second recovery admin | **Name one trusted person before external launch**, or accept in writing that a second, separate incident on the same account can't be opened by you alone | The design refuses one admin authorising a new incident after handling the earlier one (`separate_admin_required`); a single-admin setup works for every first incident |
| R4 | Deletion-delay switch | **Leave OFF until the iOS floor is 89 or higher**, then turn on | Build 87 deletes at once and can't show a date; Builds 89/90 do the step-up and show the date |
| R5 | Passkeys / second factor (D4) | **Defer until after launch**, recorded as accepted | Supabase passkeys are experimental with no confirmed React Native support; optional enrolment protects only those who enrol |
| R6 | Residual risk: SIM-swapper who keeps a session alive 7 days can still move the number | **Accept in writing for launch**; revisit with passkeys | Inherent to SMS sign-in; notices + hold are the mitigation |
| R7 | Privacy sentences (deletion timeline; recovery evidence kept 24 months in the audit) | **Approve the drafts**, published with 0375 | Release gate requires them |
| R8 | Tabletop rehearsal of the runbook | **Do it** (30 min, CLAUDE drives with you) | The runbook has never been rehearsed |
| R9 | Apple wording of the delayed-deletion screen | **CLAUDE reviews against 5.1.1(v)** and shows you | Required before Review sees it |
| R10 | Controlled real-SMS test on production after deploy | **Required** (two test numbers, you present) | Only real Twilio Verify proves the step-up path |

---

## 4. B5 authentication settings (production Auth config = APPROVAL)

Read from production today (read-only, filtered to these keys):

| Setting | Production now | Recommended | Notes |
|---|---|---|---|
| Minimum password length | 6 | **10** | Only email accounts have passwords (reviewer, business owner, test account). Existing shorter passwords still sign in |
| Password change needs a fresh code | off | **on** | A stolen session can't change the password and lock the owner out |
| "Password changed" email | off | **on** | Template already set |
| "Phone changed" / "Email changed" emails | off / off | **on / on** (optional, adds to B5) | Only reaches accounts with an email; 0375 already sends an in-app notice |
| Leaked-password check (HIBP) | off | **leave off** | Needs the Supabase Pro plan (spending) |
| Required characters | none | **none** | Length beats composition rules |
| Sign-up | closed (`disable_signup` true) | **keep closed** until 0436-0440 etc. are live | Your 2026-11-29 rule |
| CAPTCHA | off | **off until the Turnstile device test passes** | Would also gate phone sign-in |
| Session time limit / inactivity limit | none / none | **none** | A mobile app keeps long sessions; 0375's 7-day rule depends on them |
| Access-token lifetime | 3600 s | **keep** | Shorter would narrow the window after a suspension (old tokens live up to 1 h) at the cost of more refreshes; revisit if suspensions become frequent |
| Refresh-token rotation | on (reuse 10 s) | **keep** | |
| SMS / OTP / verify rate limits | 30 per hour each | **keep** | |
| MFA: TOTP enrol | on | **keep** (nothing offers it in the app) | Harmless; 0375 honours aal2 if ever used |
| Anonymous sign-in, manual identity linking | off / off | **keep off** | |

Fixed today (CLAUDE): the B5 script expected sign-up to be OPEN in its "must stay untouched" list, so its `verify` step would
have reported a false failure after you closed sign-up on 2026-11-28. Now expects closed. Approval code unchanged:
`b5:126c06eaa041a886eacbf236dda3c4acdca9be11cf9d9c65cfd3f28fadad56ff` (password 10, re-authentication, password-changed email).
Adding the phone/email-changed emails would change the code; say if you want them.

---

## 5. Anthropic and AWS: steps and estimated costs (OWNER; spending = APPROVAL)

Prices: Anthropic's published rates for the model Nearby uses for screening (`claude-haiku-4-5`): **$1 per million input
tokens, $5 per million output**. AWS rates below are approximate and must be checked on AWS's pricing pages before you enable
anything.

Estimate per screening call (a post, offer or message: roughly 1,500 input tokens incl. instructions, 150 output) ≈ **$0.002**.

| Volume | Monthly Anthropic cost (screening only) |
|---|---|
| 100 screenings/day (early launch) | ≈ $7 |
| 1,000/day | ≈ $70 |
| 10,000/day | ≈ $700 |
AI features (Tell Nearby, read-this-for-me, intent understanding) add to this, usage-dependent.

**Production Anthropic** (the blocker for 0372/0373 and everything after):
1. console.anthropic.com, the production organization -> Billing -> buy prepaid credit: **$25** to start; auto-reload OFF.
2. Settings -> Limits -> monthly spend limit **$50** (stops a runaway loop; raise as usage grows).
3. Billing -> low-balance email alert at **$10**.
4. Tell me; CLAUDE checks (read-only) that screening answers again (one test call through staging's functions is not
   possible with production's key; the production check is a single screening of a test offer after your go-ahead).
Then M6 is met. 0372 still needs its own deploy approval.

**Staging Anthropic** (M5 outage test): separate organization (created 2026-12-05, billing on hold): **$10** credit, **$20**
monthly limit, low-balance alert, API key `nearby-staging`, then `node scripts/staging/provider-secrets.js set anthropic`.
The M5 test uses only a few dozen calls (cents).

**Staging AWS** (M5 photo + text moderation): IAM user `nearby-staging-moderation`, inline policy
`scripts/staging/aws-moderation-iam-policy.json` (3 actions, us-east-1), access key, Budgets alert $5/month, then
`provider-secrets.js set aws`. Approximate rates: Rekognition image moderation about $0.001 per image; Comprehend about
$0.0001 per 100 characters (minimum 3 units per call). The test is a few dozen calls: under $1, possibly inside AWS's free
tier.

Optional later (not now, code change, frozen): Anthropic's newer `claude-haiku-5-5` is listed at $0.10 / $0.50 per million,
about a tenth of the current cost; switching models needs its own testing and approval.

---

## 6. Privacy Policy and website (prepared here; publishing = APPROVAL; counsel first)

What exists:
- The rewrite draft: branch `privacy/policy-rewrite-2026-12-06` (describes production as it is today).
- The single counsel page: `PRODUCT_AUDIT/privacy-review/PRIVACY_CONSOLIDATED_REVIEW_2026-11-30.md` + Round 6's nine items
  and the today-vs-after table (`ROUND6_PRIVACY_AUDITS_2026-12-12.md` section 8/8b).

Added today for counsel (not yet in the draft):
- **Deletion record outside the database (0462/0466):** "When you delete your account we keep a one-way coded form of your
  account number, with the deletion date, for up to 13 months, in a separate storage service (Cloudflare R2), so that if we
  ever restore a backup your account stays deleted. It contains nothing else about you." Add Cloudflare R2 to the provider
  list. Published with 0466; its marker must name 0467 as well (`<!-- nearby-processing: 20270466 -->` and
  `<!-- nearby-processing: 20270467 -->`: both migrations carry the privacy release gate, and `deploy.js` refuses either
  without its own marker).
- Publish-now candidates (true today, no deploy needed): backups 35 days (once you adopt the schedule), the missing
  providers (Expo, GitHub Pages, Cloudflare Turnstile, Anthropic, GIPHY), the subscription sentence.

Website re-export: CLAUDE prepares it after the full local run finishes (disk is at 90%; the run needs the room): export
from this branch into a scratch folder, never `docs/`, then the headless website checks. Publishing (merge to main =
GitHub Pages) stays a separate approval.

---

## 7. iPhone tests and Tier 1

**Now, on Build 89 (TestFlight) or 87:** the three checks in `PRODUCT_AUDIT/IPHONE_CHECKS_2026-12-05.md` (Set as Main
Photo, Dating Browse, Manage Subscription), one at a time, result codes PASS / FAIL / USABILITY / SETUP-BLOCKED. Their server
side is live today, so they don't need Build 90.

**Tier 1: recommended on Build 90**, not 89 (Build 90 replaces 89; running Tier 1 twice costs you a session). The existing
run order (`FIRST_PHONE_SESSION_RUN_ORDER_2026-10-23.md`, Tier 1 items 0-9) was written for Build 87; for Build 90 it is run
in this order, on production (database 0349):
1. Run order Tier 1 items 0(a)-(e): sign in to your existing account, Profile, another profile, notifications, Plans.
2. Build 89 checklist (`BUILD89_CONSOLIDATED_CHECKLIST_2026-11-29.md`): the device items still open.
3. Build 90 additions (client-only, all visible on production):
   - Appearance: Settings -> System / Light / Dark; coral buttons with dark text; pressed buttons dim slightly, never vanish.
   - Error colour + icon under a field (e.g. Create with a blank title).
   - Failed reads: airplane mode, open Home / Plans / Friends: "Couldn't load … Try again", never an empty state; Try again
     after reconnecting fills it.
   - Home quick-pick tiles (Option B): tinted tile, coloured icon, light + dark.
   - Permission texts: first time each prompt appears (camera, photos, location, microphone, calendar, contacts), the wording
     matches `app.json`; no Bluetooth prompt anywhere.
   - Sign-out on a shared phone: sign out -> sign in with a second test account -> none of your notifications, badge, live
     share or recent items remain.
   - Data export (the export in Settings): the share sheet opens; after sharing, the file is gone from the phone.
   - Account deletion messaging: only on a throwaway test account created for it; never yours, never applereview (the App
     Review account must keep working).
4. Server-dependent Round 6 features (message previews switch, Dating privacy, live share 3 h cap, provider deletion
   "pending") can't be seen on production until their migrations deploy: they are checked on the staging iPhone build of
   Build 90 against staging (already verified there through the API).
Result codes as in the run order; a Build 87/89 result for a Build 90 item = SETUP-BLOCKED, never FAIL.

---

## 8. Build 90 (APPROVAL; you run EAS)

Ready to propose once the full local run (v634, started 02:35 UTC at 4bd4ec179) passes. The packet:
- Commit: the branch head at approval (I will name it after the run; docs-only commits after the run don't change the app).
- Contents: section 3 of `NO_SPEND_WORK_2026-12-05.md` + Round 6 app changes (message-preview switch, permission texts in 11
  languages, Bluetooth removed, sign-out resets, export file cleanup, deletion "pending" + subscription warning, failed-read
  notices, block fail-safe, shared People header, Option B tiles).
- Native: yes (permission strings, removed Bluetooth permission, two patch-package patches): a full EAS build; no
  `expo-updates`, so only a new build carries any of it.
- Commands you run: `eas build:version:get -p ios` (expect 89 -> next 90), `eas build --profile production -p ios`, then
  `eas submit -p ios` for internal TestFlight; optional `eas build --profile staging -p ios` (staging values exported first).
- Translations: 41 keys / 410 strings changed since Build 89 (`/workspaces/.nearby-verify/v634/native-review-b90.md`), plus the
  permission texts and `src/i18n/ui/coverage.js` by hand. Lint since Build 87: 367 keys / 2,933 strings, 4 "untranslated"
  flags that are all correct words (French "Plans", "invitations"; German "System"; Tagalog "System", reviewer may prefer
  "Sistema"), 14 loanword notes. Native review stays open; it doesn't block an internal TestFlight build.

---

## 9. Master checklist: what can move now without production

| Item | Who | Status after today |
|---|---|---|
| B5 script expected-value fix | CLAUDE | DONE |
| Native-review list for Build 90 | CLAUDE | DONE (above) |
| Privacy additions for 0466/0467 | CLAUDE | DONE (section 6), counsel next |
| Website re-export (scratch folder) + headless checks | CLAUDE | after the full run |
| Release-compat evidence through 0467 | CLAUDE | part of the full run |
| RevenueCat test-customer helper | CLAUDE | built when you finish section 2's steps |
| Production version of the deletion-record secrets script | CLAUDE | built when you approve the deploy plan |
| Production account-deletion completeness test (adapt the staging script) | CLAUDE | can be prepared now; runs only after deploy |
| R2 production bucket, key, encryption key | OWNER | section 1 |
| RevenueCat staging project | OWNER | section 2 |
| 0375 decisions R1-R10 | OWNER | section 3 |
| B5 approval | OWNER -> APPROVAL | section 4 |
| Anthropic production funding (unblocks 0372+) | OWNER (spending) | section 5 |
| Staging Anthropic + AWS keys (M5) | OWNER (spending) | section 5 |
| Staging Google Maps key (staging map checks) | OWNER | unchanged |
| Backup passphrase for the next production backup | OWNER, at deploy time | unchanged |
| iPhone checks A-C | OWNER | section 7, now |
| Build 90 | APPROVAL | section 8, after the run |
| Tier 1 on Build 90 | OWNER | section 7 |
| Native-speaker review | OWNER (reviewers) | open |
| Privacy Policy counsel review + publication | OWNER + counsel -> APPROVAL | open |
| Revoke the temporary staging token at the end of this round | OWNER, then CLAUDE checks 401 + deletes the file | open |
| Supabase support ticket (HS256 admin route) | waiting on Supabase | open |
| Production migrations 0350+ | APPROVAL each, number order | on hold as before |
