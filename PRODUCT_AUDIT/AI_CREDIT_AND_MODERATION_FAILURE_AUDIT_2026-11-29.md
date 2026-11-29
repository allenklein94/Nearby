# Anthropic credit outage + moderation failure audit (2026-11-29)

Owner request 2026-11-29: which features the Anthropic credit problem affects, which fail safely, which become unavailable,
and whether unmoderated content can become publicly visible. Read-only: production code (repo source, deployed bundles from
`/workspaces/.nearby-verify/backups/edge-bundles-20261129/` spot-checked by string), production logs (new logs API) and
production row counts. Nothing changed in production.

Evidence the outage is real: `resweep-business-content` v4, 2026-11-29 04:00:03 UTC, HTTP 500, log line
`contentClassifier: SERVICE_FAILURE unexpected Anthropic response 400 ... "Your credit balance is too low"`.

## 1. Which moderation uses which provider

| Content | Screened by | Provider | On failure | Status on prod (0349) |
|---|---|---|---|---|
| Profile main + extra photos | `moderate-photo` | AWS Rekognition (moderation labels + face age) | FAILS CLOSED: an age check that can't complete = not verified; unverified photos are readable only by their owner (0349) | Verified live 2026-11-29, 32/32 API checks (section 4) |
| Business offers, profile text, logos, creatives, availability, business replies | `screen-business-content` (+ `_shared/contentClassifier.ts`) | Anthropic | FAILS CLOSED: SERVICE_FAILURE -> "Try again", nothing published | Owner can't publish screened business content until credit returns |
| Periodic re-check of live business content | `resweep-business-content` (cron) | Anthropic | Re-check skipped (500), content stays as it was, no record, **no alert** | Failing every run |
| Chat images | `moderate-chat-image` | Anthropic | FAILS CLOSED (`safe:false`) | **No caller in build 87**: chat photos/videos are not screened at all (private, report-based by design, idea 21) |
| Free text (bio, gathering, community, Q&A, chat, notes, asks...) | `moderate-text`, called by 17 screens | AWS Comprehend (not Anthropic) | **FAILS OPEN**: function returns `safe:true` after one retry; client also returns `safe:true` on any error or missing session | Client-side only: a direct API write skips it entirely |
| Public text, server-enforced | 20270373 (STAGED) `userContentClassifier` | Anthropic | Fails closed | NOT LIVE. Once live, **no credit = nobody can publish public text** |
| Stories (public / friends), Business Moments, gathering memories | nothing | - | - | **Unscreened**; 0 rows today; closed by STAGED 0388 / 0389 / 0390 |
| Gathering cover photos | nothing | - | - | **Unscreened**, readable by anyone who can see the gathering; 0 files today; host-only by STAGED 0390 |

## 2. Features that are unavailable while credit is out (no safety impact)

All return 5xx or a clear error; none publishes anything:
- `create-assistant` (typed-ask understanding): 500 -> the app falls back to the deterministic rules (item 61). Works, less smart.
  Minor: `check_and_increment_ai_use` counts the attempt before the AI call, so failed calls still use up the person's daily allowance.
- `business-onboarding-assistant` (Tell Nearby), `business-ai-assistant`, `ai-concierge`, `read-offer-creative`
  ("Read this for me"), `rewrite-offer-plain-language`, `translate-message` (500 "Translation failed"),
  `generate-icebreaker` / `-introduction` / `-strengths` / `-courage-message`, `rehearsal-chat`: unavailable.

## 3. Can unmoderated content become visible to others on production today?

Yes, in these ways. All are known and covered by staged work, but **they are live now**:
1. **Free text through a direct API call** (or when Comprehend fails): any signed-in account can write a bio, gathering title
   or chat message without moderation. Public text: closed by 0373 (staged). Chat: reports-based by design.
2. **Public / friends Stories, Business Moments, gathering covers**: posted without any screening and readable by their audience
   (public = everyone signed in). Closed by 0388-0390 (staged). Production holds 0 of each, and sign-up is closed (only the
   owner's accounts exist), so nothing is exposed today.
3. **Business offer text via a direct `submit_business_offer` call** skips screening (known residual; closed by 0372, staged).
4. **`business-logos` is a public bucket**: an uploaded logo file is reachable by its URL before or without screening. The app
   shows only screened logos, but the file itself isn't protected. 0 files today. Not covered by a staged migration (to decide).

Profile photos are NOT among them: verified live today (section 4).

## 4. Profile photo pipeline, live production test (2026-11-29 14:08 UTC)

`scripts/live-verify/photo-api-prod-test.js`, dedicated test account only, 3 generated gradient JPEGs (no faces), owner-authorized.
32/32 PASS (log `/workspaces/.nearby-verify/v514/photo-api-prod-test.log`): profile created in build 87's shape; own row via
`get_my_profile` with private columns (the open own-row check, now PASS); direct private-column reads refused (403); the client
can't mark a photo verified (403, main and extra); before screening another signed-in viewer can't read the photo and signed-out
links are refused; `moderate-photo` (main + extra) = ok + verified, each verdict bound to its exact storage object; after
screening the viewer can read it, signed-out still refused; the unscreened extra stays hidden; Set as Main with a screened extra
keeps both results; Set as Main with an unscreened extra leaves the main unverified and hidden; no automated report. Cleanup:
storage files, extras and profile deleted; no row anywhere in public / private / storage references the account; profiles 4,
extras 10, files 17, reports 1, push outbox 2 = identical before and after. Function logs: 2 x 200, 0 errors.

## 5. Required before launch (proposed; nothing changed)

1. **Anthropic credit + an alert on credit exhaustion.** After 0372/0373 deploy, an outage blocks all business content AND all
   public text. Today a failing resweep is silent. Proposed: a daily check (e.g. `supabase-logs.js` for SERVICE_FAILURE lines)
   that notifies the owner. Owner: funding + billing alerts in the Anthropic console.
2. **Deploy 0372, 0373, 0388, 0389, 0390** (already in the approved sequence) before any outside user: they close items 3.1-3.3.
3. **Decide `moderate-text`'s fail-open.** Once 0373 is live, server screening is the real gate and the client check is only a
   courtesy; until then fail-open means a Comprehend outage lets text through. Option: leave as is (0373 makes it moot), or make
   the client block with "Try again" on a service failure (a client change for a later build).
4. **`business-logos` public bucket**: decide whether unscreened logo files must be unreachable (private bucket + signed URLs,
   or upload to a private staging path and copy on approval). Low exposure (0 files, business owners only).
5. **Chat images stay unscreened** (accepted design, idea 21: reports-based). `moderate-chat-image` is unused: keep or remove.
6. Minor: failed AI calls still consume the person's daily AI allowance (`create-assistant` and siblings count before calling).

## 6. Status after the P2 moderation round (2026-11-29, branch `post-p1/moderation-gates`, STAGED, nothing deployed)

| Section 5 item | Status |
|---|---|
| 1. Credit alert | BUILT: 20270443 alerts admins once per provider outage (Anthropic credit = at the first failure), one reminder / 24 h, once on recovery; separate outages for AWS Rekognition (photos) and AWS Comprehend (text); scheduled moderation jobs alert when they fail or stop running (edge job reports + pg_cron watchdog every 15 min); a job failing because its provider is already down raises no second alert. Journey `moderationMonitoring` 14/14 (fails without 0443). Restore steps: `ANTHROPIC_CREDIT_RESTORE_2026-11-29.md`. |
| 2. Deploy 0372 / 0373 / 0388-0390 | Reviewed: they close 3.1-3.3 as written (no duplicate work). Still to deploy in the approved order. |
| 3. `moderate-text` fail-open | FIXED (client + function): a check that can't run = "Couldn't check this right now" + Try again on every caller; nothing posted. Builds <= 88 keep failing open on a network error (server screening 0373 is the gate for public text). |
| 4. `business-logos` public | FIXED: private upload bucket + publish only approved bytes (0441 sec 4), old-build uploads moved private before screening, client writes to the public bucket removed by 0442 (needs build 89). Real Storage API test 41/41. `MEDIA_STORAGE_AUDIT_2026-11-29.md`. |
| 5. Chat images | Unchanged (accepted design, report-based). |
| 6. Failed AI calls use allowance | Unchanged (minor). |
| New: offer media readable signed out | FIXED: 0441 sec 1. |
| New: voice intros unscreened + open | FIXED: 0441 sec 2 (owner only). |
| New: four buckets without type / size limits | FIXED: 0441 sec 5. |
| New: business-request note + partnership message to a business screened only in the app | DECIDED (owner 2026-11-29, M8: screened before delivery) + BUILT as 20270445 (also customer -> business messages; held = withheld until approved; needs-build 89). Journey `businessDirectedText`. |
| New: gathering memory photos unscreened | DECIDED (owner 2026-11-29, M7: keep the feature, screen it) + BUILT as 20270444 (shared only once moderate-photo approves the exact stored object; outage = pending + retry worker + poster Try again; admin decision). Journey `gatheringMemoryScreening`. |
| New: builds <= 88 public logo uploads exposed until screened | BUILT as 20270446 (server quarantine whatever the app does; never given up; failures alert). Window + CDN limit: `UGC_SURFACE_BYPASS_AUDIT_2026-11-29.md`. |
| New: surface audit (all text / image / media) | `UGC_SURFACE_BYPASS_AUDIT_2026-11-29.md`: 3 outside-address / unscreened-text gaps fixed in 20270447 (profile music, shared playlist media, chat GIF host); 2 owner decisions (group-chat queue vs the 2026-10-31 decision; signed-out guest pages). |
