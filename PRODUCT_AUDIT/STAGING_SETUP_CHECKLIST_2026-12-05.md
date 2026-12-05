# Staging: everything still needed for real end-to-end testing (2026-12-05)

One list, replacing the scattered setup notes (`STAGING_PROVIDERS_SETUP_2026-11-30.md`, `BUILD89_NEXT_STEPS_2026-12-02.md`
section B, `GOOGLE_CLOUD_SETUP_2026-10-22.md`). Staging = `nearby-staging` (hxsioiiulubavhogzipo). Nothing here touches
production. **Never copy a production secret into staging:** every key below is a NEW, staging-only key.
`scripts/staging/provider-secrets.js` refuses production's project and refuses a key whose sha256 equals production's.

## What staging has today (read-only, 2026-12-05, names only)
Secrets: `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO`, `BUSINESS_WEB_URL` + Supabase's own. Missing: every AI and
moderation key. Database at 0450 (+0417). 36 edge functions = tag `build-89-rc1-2026-11-30`. Test sign-in code valid to
2026-12-09. The ordinary staging token can't reach production (403, checked today).

## 1. Needs a "yes" from you only (Claude does the rest)

| # | What | Why | Exact change |
|---|---|---|---|
| 1.1 | **Website browser access (F1) on staging** | the website can't call any function (offers, availability, profile text, Host a Gathering, AI assistant) | secret `NEARBY_WEB_EXTRA_ORIGINS=http://127.0.0.1:8787` (staging only: the local website export; production never sets it) + redeploy the 19 website functions from `post-b89/website-fixes` (list + diff in `WEBSITE_FIXES_2026-12-05.md` section 2). Rollback = redeploy the same 19 from the tag. |
| 1.2 | **Test sign-in code renewal** | expires 2026-12-09 | `node scripts/staging/renew-test-otp.js` (expiry only; needs `.claude/staging-auth-token`, revoked 2026-12-02: either a new temporary scoped token, or you renew it in the dashboard: Authentication > Sign In / Providers > Phone > test numbers). |
| 1.3 | **Hosted photo-storage test** | the Storage API media gates (0441/0442/0444) pass locally only | Claude adapts `scripts/replay/media-gates-storage-api.js` to a staging mode (real sign-ins of the fixture accounts instead of locally minted tokens), runs it once (writes labelled fixtures, deletes them by id, reports leftovers). Memory-photo approval (0444) needs 2.2 first; the rest doesn't. |

## 2. Needs your accounts (nobody else can create these)

| # | Key | Where to create | Put it where | Unblocks |
|---|---|---|---|---|
| 2.1 | **Anthropic, staging-only** | console.anthropic.com: NEW organization with a new email (owner decision 2026-11-21), $10 prepaid, $20/month limit, low-balance email, API key `nearby-staging` | `! node scripts/staging/provider-secrets.js set anthropic` (typed hidden) | all screening (offers, public text, notes, group chat), AI assistant, Tell Nearby, B1/B3 through the website, M5 Anthropic half |
| 2.2 | **AWS, staging-only IAM user** `nearby-staging-moderation` | IAM, no console access, inline policy = `scripts/staging/aws-moderation-iam-policy.json` (3 actions, us-east-1), access key "Application running outside AWS"; optional $5 budget alert | `! node scripts/staging/provider-secrets.js set aws` | photo moderation (profile, memories, logos), Comprehend text check, M5 AWS half |
| 2.3 | **Google Maps, staging-only key** | Google Cloud (same project is fine): Credentials > Create API key, restrict to iOS apps, bundle `com.allenklein.nearby.staging`, APIs = Maps SDK for iOS (+ Places API (New) + Geocoding API only if you want address search tested on staging) | Expo project `@allenklein94/nearby-staging`, environment `preview`: `NEARBY_STAGING_GOOGLE_MAPS_API_KEY` (sensitive), then a new staging iPhone build (`eas build --profile staging -p ios`, you run it) | every map screen in the staging app (blank today: those checks are SETUP-BLOCKED, never FAIL) |
| 2.4 | Google Web Risk (optional) | Google Cloud: enable Web Risk API, key restricted to it | `GOOGLE_WEB_RISK_API_KEY` on staging (ask Claude for a `provider-secrets.js` slot first; it has none today) | public text containing a link: without it the link check answers "unavailable" (`_shared/linkSafety.ts:176`). Production has no key either: a launch decision, not only staging |

## 3. Deliberately NOT set on staging
Stripe (test mode off by design), RevenueCat, sponsored flags, `REVIEWER_EMAIL` / `REVIEW_LOGIN_PIN` (Apple review login only),
`EXPO_ACCESS_TOKEN` (only once Expo enhanced push security is turned on).

## 4. After 2.1 + 2.2 (Claude runs, one heavy job at a time on staging)
1. Website business flows through the real UI: send an offer, post availability, profile description save, Host a Gathering
   (B1 personal vs business, B3 one Publish = one gathering), AI assistant.
2. M5 live outage/recovery (`STAGING_PROVIDERS_SETUP_2026-11-30.md` M5-1..M5-8), evidence in `evidence/m5-staging-outage.md`.
3. The `(S)` lines of `BUILD89_CONSOLIDATED_CHECKLIST_2026-11-29.md` that need live screening (N-1..N-4, N-7..N-9).

Order that unblocks the most soonest: **1.1 -> 2.1 -> 2.2 -> 1.3 -> 2.3**.
