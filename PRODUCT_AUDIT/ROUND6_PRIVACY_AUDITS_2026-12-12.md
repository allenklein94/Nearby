# Round 6 privacy audits and fixes (2026-12-12)

Branch `post-b89/website-fixes`. Owner instruction of 2026-12-12 (decisions D1/D2, retention periods, export, permission
translations, R6-5..R6-9 + R6-11). Status words: BUILT / TESTED LOCALLY / VERIFIED ON STAGING / VERIFIED ON A DEVICE / DEPLOYED.
Nothing here is in production (production is at 0349). No Privacy Policy published, nothing merged to main, no paid service.

## 1. Sensitive profile fields (R6-1)
- D1 ethnicity private by default + D2 dating answers Dating-only, per-answer opt-in: BUILT (20270459), TESTED LOCALLY, on
  STAGING (deployed 2026-12-06 23:45 UTC; journey `sensitiveProfileFields` 8/8). Matches the owner's 2026-12-12 decisions.
  Server-enforced on every read path (direct `profiles` reads, both people views, the Dating search function, embeds through
  the same views); no server-side response cache exists, a phone keeps what it loaded until it reloads.
  `profileColumnPrivacy` journey updated (ethnicity now shown only to people who turned it on). Client floor: build 90 (added
  to `releaseGates.js`). OWNER: whether Diet (Halal/Kosher) and Cultural values join the Dating-only list (one line each).
- D3 Dating discoverability: INVESTIGATED, NOT CHANGED (owner asked for the explanation first). See section 9.

## 2. Event-log retention (0458 + 20270460)
- Periods APPROVED by the owner 2026-12-12 as engineering defaults (events 180 d, notification rows 90 d, stuck pushes 7 d).
- Staging: 0458's job `purge-event-logs` has run 6 times (04:29 UTC daily, 2026-12-07..12, all "succeeded"). What it
  deleted: **0 events and 0 notification rows, provably** (staging's oldest event is 2026-11-19, younger than both periods on
  every run date). Stuck pending pushes: **cannot be reconstructed** (pg_cron stores only "1 row"); staging has 0 outbox rows
  of any status today. This gap is why 20270460 now records every run's counts (`private.retention_job_runs`, 400 days).
- Deletion-count preview: `private.preview_event_log_purge()` (20270460). PRODUCTION, read-only, 2026-12-12: **0** events
  older than 180 d (1 event in total), **0** notification rows, **0** stuck pending pushes. The first production run deletes
  nothing.
- Interference check (code, replay at 0462): no trust & safety evidence, legal hold (0395: reports, removals, review cases,
  ID submissions), held-account evidence (0402), offer evidence (0416) or review case reads the event logs; each keeps its own
  copy. Readers: insert-time handlers and the service-role analysis views `request_journey` / `intent_funnel` (offer sent /
  accepted / redeemed times: after 180 days these lose the event time; offer rows keep their own columns except "sent"). No
  analytics outside the database reads them (PostHog has its own events). Delivery: only never-deliverable 'pending' rows go;
  'queued' / 'retry' / 'failed' keep `retry_push_outbox`'s rules; dedupe keys live 7 days as before.
- Exceptions to document (no code needed today): an active dispute or investigation needing an event older than 180 days
  must copy it into the case/evidence before then (the evidence tables are the record, by design). Legal retention: none
  known for these logs; counsel question L4.

## 3. Personal data export (R6-3: 20270457 + 20270461 + export-data)
| Check | Result | Where |
|---|---|---|
| Large accounts | DEFECT FOUND + FIXED. 0457's one call: 25k sent messages + 20k activity rows = 10 s / 25 MB, 75k + 50k = 34 s / 72 MB; the API role's 8 s statement limit would always refuse such an account. 20270461 reads in pages: same 25 MB account = 139 pages, slowest 93 ms, 1.6 s total; 72 MB account = 204 pages, slowest 307 ms, 11 s total | `scripts/replay/export-scale-local.js` (local) |
| Why the 8 s limit no longer applies | The limit is PER DATABASE STATEMENT. The old export was one statement (34 s for the 72 MB account). Paged, each page is its own statement: slowest 307 ms; 11 s is the total of 204 statements. Resolved, not moved, for the database | `export-scale-local.js` |
| Edge-function memory (found 2026-12-12) | DEFECT FOUND + FIXED. The work had moved into export-data, which built the whole file in memory: 72 MB file = 308 MB peak in Deno vs Supabase's 256 MB edge limit (supabase.com/docs/guides/functions/limits, read 2026-12-12: 256 MB memory, 2 s CPU, 150 s wall on Free). Now streamed page by page: 109 MB peak, flat (a 300 MB file also 110 MB). Text byte-identical to the old output + a final `"complete": true`; a failure after the first byte aborts the stream; the app refuses any file without the marker. Remaining ceiling = 2 s CPU: ~0.74 s for 72 MB, so roughly 150-200 MB of export (far beyond realistic accounts; an async export job would be the fix if ever needed) | builder tests 11/11, Deno measurement (scratch script), journeys 13/13 |
| Pagination | 2,000 rows a page (cap 5,000), primary-key order; `more` flag; parity with the one-call export proven section by section | journey `personalDataExportPaged` 7/7 (fails rolled back) |
| Media | the person's own uploaded files (Storage owner = the person) listed with a 7-day signed link; ID-document images listed WITHOUT a link (deleted after review; a copy in a shared export file is the higher risk) | 0461 + `_shared/personalDataExport.js` |
| Expired links | links stop after 7 days (stated in the file + `links_expire_at`); a new export gives fresh links; a deleted account's files are deleted, so its links stop at once | builder tests 7/7 |
| Shared records | own rows + rows of shared objects the person is a side of; never another person's private rows (their message text, contacts, blocks, swipes, notices). Messages RECEIVED in a 1:1 chat are NOT exported today: counsel question L2 | journeys + staging HTTP check |
| Access control | the caller's own session decides; the database functions are service-role only; no token / forged token = 401; a signed-in client calling the functions for another person = refused | staging HTTP (below) + journeys |
| Partial failures | any failed page, file list or signing = the whole export fails (never partial) | builder tests 7/7 |
| No secrets | Spotify tokens, push token, credential fields absent | staging HTTP + journey |

Staging HTTP test `scripts/replay/export-data-staging-api.js` (admin-created labelled password accounts, own uploads, real
download inspected and saved mode 600, cleanup verified). Run 2026-12-12 against the export-data CURRENTLY on staging (the old
15-table version, 0457's function not yet redeployed there): 13 pass, 3 expected fails (old format; no emergency contacts in the
old export). **The new export is NOT yet verified on staging**: deploying 0460-0462 + export-data there needs a new staging
Management API token (the saved one is rejected since about 2026-12-07). Do not count the export as passed until that run shows
16/16 and the saved download is inspected.

### 3a. The 78 exclusions, individually (77 + `private.deleted_accounts` from 0462)
| # | Table | Reason | Why (counsel to confirm each) |
|---|---|---|---|
| 1 | `auth.identities` | auth_internal | sign-in machinery (sessions, tokens, MFA, rate counters); the account's email, phone and sign-in times ARE exported under "account" |
| 2 | `auth.mfa_factors` | auth_internal | sign-in machinery (sessions, tokens, MFA, rate counters); the account's email, phone and sign-in times ARE exported under "account" |
| 3 | `auth.mfa_recovery_code_sets` | auth_internal | sign-in machinery (sessions, tokens, MFA, rate counters); the account's email, phone and sign-in times ARE exported under "account" |
| 4 | `auth.oauth_authorizations` | auth_internal | sign-in machinery (sessions, tokens, MFA, rate counters); the account's email, phone and sign-in times ARE exported under "account" |
| 5 | `auth.oauth_consents` | auth_internal | sign-in machinery (sessions, tokens, MFA, rate counters); the account's email, phone and sign-in times ARE exported under "account" |
| 6 | `auth.one_time_tokens` | auth_internal | sign-in machinery (sessions, tokens, MFA, rate counters); the account's email, phone and sign-in times ARE exported under "account" |
| 7 | `auth.scim_users` | auth_internal | sign-in machinery (sessions, tokens, MFA, rate counters); the account's email, phone and sign-in times ARE exported under "account" |
| 8 | `auth.sessions` | auth_internal | sign-in machinery (sessions, tokens, MFA, rate counters); the account's email, phone and sign-in times ARE exported under "account" |
| 9 | `auth.webauthn_challenges` | auth_internal | sign-in machinery (sessions, tokens, MFA, rate counters); the account's email, phone and sign-in times ARE exported under "account" |
| 10 | `auth.webauthn_credentials` | auth_internal | sign-in machinery (sessions, tokens, MFA, rate counters); the account's email, phone and sign-in times ARE exported under "account" |
| 11 | `private.deleted_accounts` | auth_internal | sign-in machinery (sessions, tokens, MFA, rate counters); the account's email, phone and sign-in times ARE exported under "account" |
| 12 | `private.business_contact_details` | business_record | belongs to a business the person manages; a separate business data request |
| 13 | `private.business_duplicate_dismissals` | business_record | belongs to a business the person manages; a separate business data request |
| 14 | `private.business_verification_events` | business_record | belongs to a business the person manages; a separate business data request |
| 15 | `public.business_content_screening_results` | business_record | belongs to a business the person manages; a separate business data request |
| 16 | `public.business_offer_outcomes` | business_record | belongs to a business the person manages; a separate business data request |
| 17 | `public.business_offer_submissions` | business_record | belongs to a business the person manages; a separate business data request |
| 18 | `public.business_opportunity_digest_state` | business_record | belongs to a business the person manages; a separate business data request |
| 19 | `private.crossed_paths_encounters` | other_person | would reveal another person who has not chosen to be visible (their notes, crossings, no-show marks) |
| 20 | `public.business_customer_notes` | other_person | would reveal another person who has not chosen to be visible (their notes, crossings, no-show marks) |
| 21 | `public.business_visit_no_shows` | other_person | would reveal another person who has not chosen to be visible (their notes, crossings, no-show marks) |
| 22 | `public.sightings` | other_person | would reveal another person who has not chosen to be visible (their notes, crossings, no-show marks) |
| 23 | `private.location_aware_sessions` | secret | credentials or hashes (tokens, contact-number hashes); exporting them would create a security risk |
| 24 | `private.phone_match_queue` | secret | credentials or hashes (tokens, contact-number hashes); exporting them would create a security risk |
| 25 | `private.push_receipt_checks` | secret | credentials or hashes (tokens, contact-number hashes); exporting them would create a security risk |
| 26 | `private.push_tokens` | secret | credentials or hashes (tokens, contact-number hashes); exporting them would create a security risk |
| 27 | `private.id_document_cleanup_log` | staff_action | records of what staff did (reviewer ids, cleanup logs, bucket settings) |
| 28 | `private.story_file_cleanup_log` | staff_action | records of what staff did (reviewer ids, cleanup logs, bucket settings) |
| 29 | `public.category_aliases` | staff_action | records of what staff did (reviewer ids, cleanup logs, bucket settings) |
| 30 | `public.category_code_followups` | staff_action | records of what staff did (reviewer ids, cleanup logs, bucket settings) |
| 31 | `public.category_suggestion_dismissals` | staff_action | records of what staff did (reviewer ids, cleanup logs, bucket settings) |
| 32 | `public.category_tag_groups` | staff_action | records of what staff did (reviewer ids, cleanup logs, bucket settings) |
| 33 | `public.category_taxonomy_changes` | staff_action | records of what staff did (reviewer ids, cleanup logs, bucket settings) |
| 34 | `public.report_actions` | staff_action | records of what staff did (reviewer ids, cleanup logs, bucket settings) |
| 35 | `public.sponsored_admin_actions` | staff_action | records of what staff did (reviewer ids, cleanup logs, bucket settings) |
| 36 | `public.sponsored_finance_approvers` | staff_action | records of what staff did (reviewer ids, cleanup logs, bucket settings) |
| 37 | `public.sponsored_placements` | staff_action | records of what staff did (reviewer ids, cleanup logs, bucket settings) |
| 38 | `storage.buckets` | staff_action | records of what staff did (reviewer ids, cleanup logs, bucket settings) |
| 39 | `private.account_recovery_admins` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 40 | `private.account_recovery_audit` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 41 | `private.account_recovery_holds` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 42 | `private.account_recovery_incidents` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 43 | `private.account_restriction_events` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 44 | `private.account_restrictions` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 45 | `private.account_review_case_events` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 46 | `private.account_review_case_members` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 47 | `private.account_review_case_photos` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 48 | `private.account_review_case_reports` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 49 | `private.account_review_cases` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 50 | `private.account_security_events` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 51 | `private.account_step_ups` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 52 | `private.behavior_case_waiting` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 53 | `private.behavior_events` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 54 | `private.behavior_signals` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 55 | `private.block_attendance_removals` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 56 | `private.block_plan_removals` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 57 | `private.business_message_alert_windows` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 58 | `private.content_removals` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 59 | `private.crossed_paths_probe` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 60 | `private.device_sightings` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 61 | `private.gathering_cancel_log` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 62 | `private.gathering_size_marks` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 63 | `private.legal_holds` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 64 | `private.limited_action_log` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 65 | `private.link_check_usage` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 66 | `private.link_sightings` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 67 | `private.memory_photo_screening` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 68 | `private.payment_exception_events` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 69 | `private.photo_fingerprints` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 70 | `private.photo_perceptual_hashes` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 71 | `private.profile_discovery_limit_days` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 72 | `private.profile_served` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 73 | `private.report_reporter_status` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 74 | `private.story_media_removals` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 75 | `private.text_sightings` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 76 | `private.ugc_screenings` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 77 | `private.unresolved_account_events` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
| 78 | `public.account_moderation_actions` | trust_safety | abuse / security / review records (reports about the person, review cases, limits reached, held evidence) |
## 4. Permission wording + translations (R6-10)
- Corrected English texts (camera, microphone, calendar, library, location, contacts): APPROVED by the owner 2026-12-12.
- All 11 languages: BUILT. iOS locale files `locales/*.json` (es, de, fr, pt, ht, zh-Hans, vi, tl + fil copy, ru, ko), wired by
  `expo.locales` + `CFBundleAllowMixedLocalizations`; `expo config` resolves all 11; guard `nativePermissions.test.js` 8/8
  (same 9 keys as English in every file). **10 non-English files machine-authored, AWAITING NATIVE-LANGUAGE REVIEW.** iOS shows
  the phone's system language (not the app's own setting); Haitian Creole is not an iOS system language. Android: no purpose
  strings exist; Play's in-app prominent disclosure for background location is still to check before any Android release.
- Consistency (code vs prompt vs policy vs Apple's privacy details):
  | Permission | Real use in code | Prompt | Privacy Policy draft | App Store privacy details |
  |---|---|---|---|---|
  | Location (when in use) | discovery, distances, meeting points; presence rounded | matches | matches | Location: precise + coarse, linked to the user (owner to confirm in App Store Connect) |
  | Location (always) | Crossed Paths, live share (max 3 h, 0455) | matches | matches (live-share retention wording outdated, section 8 item 5) | same |
  | Camera / microphone | profile, stories, business moments, ID verification; voice messages, voice intro, video sound | matches | covered as photos/voice/ID content (no device-permission list; not required) | Photos or videos + Audio data: user content |
  | Photo library | profile, chats, stories, gatherings, memories, business media | matches | covered | same |
  | Contacts | numbers sent to the server only to match, not stored; a daily count kept | matches ("never store your contacts") | matches | Contacts: NOT collected if numbers are not stored (owner/counsel to confirm the label choice) |
  | Calendar | reads chosen calendars on the device; saves an event the person chooses | matches | matches ("stay on your device") | not collected (stays on device) |
  The App Store privacy details are filled in App Store Connect by the owner; no copy is in the repo (owner action O5).

## 5. Account deletion re-audit (R6-5)
- Database: Round 5 staging completeness test (every table scanned after delete-account) 35/35 with 0454. New in Round 6:
  `profiles.private_basics` / visibility columns / message-preview setting go with the profile row; `retention_job_runs` holds
  no person; the export stores nothing server-side; **20270462** keeps only the deleted account's id + time (13 months) so a
  backup restore can delete it again (new, by design, declared `release-gate: privacy`).
- Storage: files are removed after the sign-in account (so a hold placed during deletion can still keep them), confirmed by
  Storage, retried by the hourly job; ID images by 0400's job. Already-issued signed links: profile photos 15 min; export
  links 7 days but their files are deleted with the account, so they stop at once.
- Phone: **FIXED** the export JSON stayed in the app's documents folder forever; now deleted after the share sheet
  (`dataExport.test.js` 3/3). Other local data: saved Discover sessions and form drafts are cleared at sign-out / deletion (code: `discoverSession.clearAll`, `formDrafts.clearUser`); R6-5a AUDITED key by key + FIXED (2026-12-12): after an account deletion every key except a device-settings allowlist (language, theme, sound-cue switch, public category caches, update-policy cache, review-prompt + hint flags) is removed (`services/deviceAccountData.js`, called by `deleteAccount` after the local sign-out; guard `deviceAccountData.test.js` 4/4). This also removes `nearby_last_location` (the last known location), calendar choices, onboarding answers, hidden chats and seen markers, which previously stayed until the app was removed. Ordinary sign-out unchanged (drafts + saved searches only): whether sign-out should also clear everything is an OWNER question (clearing would replay once-only moments after signing back in).
- Outside services (what holds the person's data and what deletion does):
  | Service | Holds | On account deletion |
  |---|---|---|
  | RevenueCat | subscriber record keyed by the Nearby account id | **FIXED**: delete-account deletes it (`REVENUECAT_SECRET_API_KEY` needed; never blocks; failure logged for a manual retry). Not configured today = skipped. Owner action O3. |
  | Apple (App Store, APNs) | purchases; device token | Apple's; push token deleted with the profile (Nearby side) |
  | Expo push | token + notification text in transit; receipts | nothing kept by Nearby after deletion; Expo's own retention (counsel L5) |
  | Twilio Verify | phone number + code logs | Twilio's retention; no API call (counsel L5; Twilio console can redact) |
  | Brevo (Auth email for old email accounts) | email address + messages | Brevo's logs; no API call (L5) |
  | Resend (business email, staging only today) | business email + message | Resend logs; no API call (L5) |
  | AWS Rekognition / Comprehend | the photo / text checked | not stored by AWS for these APIs (AWS terms; L5) |
  | Anthropic | text sent for AI features | API inputs kept up to 30 days for abuse monitoring under Anthropic's commercial terms (L5) |
  | PostHog | app-generated id, events, IP, device | NOT linked to the account (no identify call in code); not deleted (L5: is a reset/delete needed?) |
  | Sentry | crash reports, device | no account id (no setUser); Sentry's 90-day default |
  | Stripe (test mode) | business payments, Connect accounts | business/tax records: kept (L5) |
  | Google (Places, Geocoding, Web Risk, Maps) | search words / addresses / links checked, IP | not linked to the account |
  | Spotify | OAuth grant | Nearby's tokens deleted; the grant stays in the person's Spotify account until they remove it (policy says so? L5) |
  | GIPHY, Cloudflare Turnstile | search words / IP | not linked |
- Partial failure: a failed step records the failure and leaves the account for the next hourly run (existing,
  `account_deletion_record_failure`); files left after a failure are retried by the job.

### 5b. Deletion at providers + subscriptions (2026-12-12)
- RevenueCat docs (api-v1, Delete Customer, read 2026-12-12): a 200 means the deletion was QUEUED; "after a 200, treat a 404 as
  confirmation". FOUND: delete-account counted 200 as done and, on failure, only logged it and told the person it succeeded.
  Now (20270465 + delete-account): failures and unconfirmed 200s are recorded (id + provider + status), re-asked hourly until a
  404 confirms, an admin alert after 48 h; the app says "pending" plainly, never "done". Journey 5/5 (fails rolled back).
- Store subscriptions: RevenueCat's docs say nothing either way; deleting a RevenueCat customer can't cancel an App Store /
  Google Play subscription (only the person can, in the store). The deletion warning now says so when an active, renewing
  subscription is found, with "Manage subscription" (the store page). Unreadable status = no line (never a false claim).
- Not verifiable here: a real RevenueCat deletion (needs REVENUECAT_SECRET_API_KEY on staging: owner decision) and the
  warning with a sandbox subscription on an iPhone (Build 90).

### 5c. Ordinary sign-out (20270464 + client, 2026-12-12)
Gaps found by code reading after 0464, all FIXED in the app (tests 24/24): (1) a sign-out interrupted by a crash or closed app
was never finished (no event at the next launch): the phone now records whose data it holds and clears anyone else's at
launch and at every sign-in, before screens read it; (2) a scheduled date check-in reminder naming the match stayed
scheduled: all scheduled + shown notifications cancelled, badge 0; (3) background location (Crossed Paths / live share) kept
running: stopped; an active live share is ended while still signed in; (4) in-memory caches (learned interests, "How was
it?", familiar hosts, nearby friend, learned trips, sponsored) survived a quick account switch: one registry reset at
sign-out and sign-in, with a guard that fails on an unregistered cache. Kept: language, appearance, sound switch, public
caches; once-only markers per account (server, else parked by id). NOT device-verified (Build 90).

## 6. ID documents (R6-6)
- PRODUCTION today (read-only, 2026-12-12): **0 ID submissions, 0 files** in `id-verification`. Nothing to delete.
- Lifecycle 20270400 (staged, own approval): approved -> images deleted 7 days after the decision; rejected -> 30 days;
  never reviewed -> auto-rejected at 60 days and deleted at once; orphan upload -> 24 h; account deletion -> next hourly run;
  deletion confirmed by Storage, retried, logged without content; uploads stay OFF until a separate approval; legal hold only
  by an admin with a written reason. The submission ROW (status, dates, reviewer) stays as the record.
- Open for the owner/counsel: (a) the deletion log (`id_document_deletion_log`: submission id, which image, times) has no
  purge: proposed 24 months (L6); (b) how long the submission row is kept after account deletion (today: it goes with the
  profile, `on delete cascade` on the user FK; the reviewer FK is `set null`): confirm (L6); (c) the export lists ID images
  without a link (0461).
- Privacy Policy draft says ID photos "are deleted when you delete your account": incomplete once 0400 is live (they are
  deleted 7/30/60 days after review); wording in section 8.

## 7. Backups (R6-7)
- Supabase plan: Free, **0 automatic backups, no point-in-time recovery** (checked 2026-11-23).
- Nearby's own backups: encrypted (`gpg`, passphrase in the owner's Bitwarden) logical dumps + Storage files, made by the
  temporary-role script before deploys: `nearby-backup-20261127T200258Z.tar.gpg` and `...20261128T173845Z.tar.gpg` in
  `/workspaces/.nearby-verify/backups` (mode 600, this codespace) + the owner's downloaded copies. Each was restored in
  isolation and verified (row fingerprints, Storage checksums) at the time. Unencrypted copies were shredded.
- FOUND: `backups/staging-20261130T014853Z/` holds an UNENCRYPTED staging dump (labelled test accounts only, no production
  data). Proposed: shred it (owner action O4; nothing in it is needed).
- FOUND 2026-12-12: an UNENCRYPTED PRODUCTION dump from the 2026-11-25 backup-script dry run,
  `catchup/backup-dryrun/prod-20261125T123511Z.dump` (full data: auth.users, profiles, messages; 306 tables; mode 600) + a
  60-byte `.env` beside it holding the temporary role's connection string (role deleted 2026-11-27). Missed by the
  2026-11-27 cleanup. Covered by the later encrypted, restore-verified backups (2026-11-27/28). REMOVED (owner approved 2026-12-12), see below.
- REMOVAL RECORD (2026-12-12, owner approved). The dump and the `.env` beside it are gone from
  `catchup/backup-dryrun/` (removed 19:44 UTC by the session that started this work, before a codespace restart; the method
  wasn't written down, the guard below uses `shred -u -n 1 -z`; on this loop-mounted disk shred is not a guarantee that old
  blocks are unreadable). Left in that folder, no user data: the dump's sha256 line, two restore logs, the extensions list and
  the 52 cron job definitions (checked: no keys, tokens or passwords in them).
  Checks made before writing this record:
  - Replacements: `nearby-backup-20261127T200258Z.tar.gpg` and `...20261128T173845Z.tar.gpg` present, sha256 = their records,
    AES-256 symmetric gpg; each was restored in isolation when made (207 tables, row fingerprints identical, Storage
    checksums). Both are newer than the removed dump (2026-11-25), so nothing recoverable was lost. A fresh decrypt + restore
    needs the owner's passphrase and was not repeated. NOTE: neither is current: production moved to 0349 on 2026-11-29 and
    has changed since; any deploy still needs a fresh same-day backup (the deploy gate requires it).
  - Credentials: production has no login role except Supabase's own (`authenticator`, `pgbouncer`, `postgres`, `supabase_*`;
    read-only `pg_roles` query 2026-12-12), so the temporary role the `.env` named no longer exists and its connection string
    can't sign in. No `.claude/prod-db-url` file exists.
  - Git: never committed. The folder is outside the repository; repo history (all branches) has no `.dump`, backup folder or
    `.env` path and no blob of dump size (largest blobs = CLAUDE_HISTORY.md and website bundles).
  - Other copies on this machine: none. Search of /workspaces, /tmp, /home: no `.dump` file; no container or volume holds a
    restored copy (the dry run's `nearby-restore` container was removed 2026-11-27).
  - NOT checkable from here (remaining possible exposure): GitHub's own storage of this codespace's disk (persists while the
    codespace exists; deleting the codespace ends it), any copy the owner may have downloaded (no record of one), and earlier
    session transcripts (they hold command output only; no dump was ever printed as far as the logs show).
- SAFEGUARD (built 2026-12-12, commit 22fd9ed70): `scripts/backup/plaintext-guard.sh`. Every logical backup run sweeps
  leftovers first and holds a lock; a failed dump or Storage run removes its own copy; encryption shreds the dump, the Storage
  folder and the passphrase copy after proving the archive; `scripts/dev/workspace-cleanup.sh` sweeps too. A run killed by a
  restart (its exit trap never runs) is cleaned by the next sweep once no run holds the lock and the item is older than 6 h
  (the gap allowed between hand-run steps). Residual: until that next sweep, a killed run's plaintext stays on disk; nothing
  runs at codespace start. Tests `scripts/backup/plaintextGuard.test.js` (4 cases) pass; `plaintext-guard.sh check` on the real
  folders = none.
- Staging dump SHREDDED 2026-12-12 (owner approved): confirmed test-only first (5 sign-in accounts, 4 `@staging.nearby.invalid`,
  phones in the reserved 561-555-01xx range), sha256 matched its record; the rollout it protected was verified 2026-12-02,
  so no replacement was needed. Sweep of /workspaces, /tmp, home: no other dumps with data (rules.sql = rate-limit settings only).
- Schedule APPROVED (owner 2026-12-12): 35 days standard. Longer (up to 12 months) only with a documented operational or legal
  reason, a set expiry date, encryption and restricted access. Current encrypted backups expire 2027-01-01 / 2027-01-02.
- (superseded wording) Proposed schedule (owner to approve; counsel L7): keep each encrypted production backup 35 days, except the latest one
  taken before each production deploy batch, kept until the next batch is verified, never longer than 12 months; the owner's
  downloaded copies follow the same dates. Access: only the owner (passphrase) + this workspace's file owner.
- Restore respects deletions: **0462 ALONE WAS NOT ENOUGH (found 2026-12-12)**. Its record lives in the same database, so
  restoring an older backup also restores the older copy of the record, which lacks every deletion made after the backup.
  The journey passed only because it restored accounts without restoring the record. FIXED in `reapply-deletions.js`: the
  deletion list must come from OUTSIDE the restored database (`--deletions-from-url` = the live database being replaced,
  and/or `--deletions-file` = a ledger exported with `--export-ledger`, ids + times only, mode 600, to encrypt); without one
  it refuses (exit 4). Real local proof `scripts/replay/restore-deletion-local.sh` 13/13: account with private bio + activity
  -> backup -> deleted -> old backup restored into a fresh database (account + private data back, record lacks it) -> refused
  without an outside record -> listed with the live record or the ledger file alone -> normal deletion steps -> sign-in,
  profile and private rows gone, dry run 0. RESIDUAL (owner decision): if the live database is wholly lost, deletions made
  after the newest ledger export can't be known. Options: export the ledger with every backup (no cost; recommended now) and,
  for no gap at all, append each deletion to a store outside this database (a separate service = paid/new: owner decision).
- (earlier wording) Restore respects deletions: **FIXED** by 20270462. Procedure (to add to the backup runbook): 1) restore into an isolated
  database, never serving traffic; 2) if the backup predates 20270462 or misses rows, copy `private.deleted_accounts` rows
  newer than the backup from the current database; 3) `scripts/backup/reapply-deletions.js --backup-taken-at=...` (dry run,
  then the printed approval) queues each through the normal deletion path; 4) run the ID-document, retention and file-cleanup
  jobs once; 5) the dry run must list 0 before the database takes traffic. Limit: the current two backups predate 20270462;
  deletions between 2026-11-27 and 0462's deploy are known only from Auth logs (production has 10 accounts, all the owner's).

## 8. Privacy Policy inconsistencies (R6-9; draft on `privacy/policy-rewrite-2026-12-06`, NOT published)
Each sentence is published with the migration that makes it true (release gate), or now when it describes today:
1. "gender, gender identity and ethnicity (each of which you can hide)" / "Your gender and ethnicity are shown unless you
   hide them" -> with 0459: "Your ethnicity is private unless you choose to show it." Lifestyle answers about religion,
   drinking, smoking, cannabis, children or the kind of relationship: "shown only on your Dating profile, to other people
   using Dating, and only the answers you choose to show."
2. Push text "includes the sender's name and the start of the message" -> with 0456: "Message notifications say only that
   you have a new message, unless you turn on message previews in Settings. Disappearing chats never show previews."
3. "download a copy of your main account data" -> with 0461 + export-data: "download a copy of your data, including links
   to your photos and files that work for 7 days. Some records are not included (sign-in machinery, safety records, other
   people's private information); you can ask us about them."
4. Retention table additions: internal activity events 180 days; notification records 90 days; undelivered notifications 7
   days (0458/0460); the id of a deleted account, 13 months, only to keep it deleted if a backup is restored (0462);
   backups 35 days (section 7, once approved).
5. "Last position of a live location share: kept ... until your account is deleted" -> with 0453/0455: "A live location
   share lasts at most 3 hours; its last position is cleared when it ends."
6. ID photos "deleted when you delete your account" -> with 0400: "deleted 7 days after an approval, 30 days after a
   rejection, or after 60 days if never reviewed, and when you delete your account."
7. Providers missing from the list: Stripe (business payments; when live), Resend (business email; when live), Google Web
   Risk (links in public text are checked against Google's list of unsafe sites), GitHub Pages (hosts the website: IP
   address + browser details). Confirm Brevo is still the Auth SMTP (read 2026-11-26).
8. Deletion at providers: add "When you delete your account we also delete your subscription record at RevenueCat; Apple
   keeps your purchase history under its own terms."
9. Sexual orientation: draft lists it among shown fields; 0439 makes it private unless shown (already a staged sentence?
   confirm in the consolidated review).
The consolidated review page (2026-12-06) is the single place counsel reads; these 9 items are added to the legal package.


### 8b. Reconciliation: accurate TODAY vs accurate only AFTER a deploy (owner 2026-12-12; checked against main's published
`docs/privacy.html`, "Last updated October 23, 2026", and production at 0349)
The nine quotes above are from the UNPUBLISHED draft. "Today" = what the published policy says vs what production does now.
| # | Topic | Published policy today | True of production today? | Replacement sentence becomes true after |
|---|---|---|---|---|
| 1 | Ethnicity, religion, lifestyle answers, diet, cultural values | Lists only pronouns, gender identity, sexual orientation, interests as optional fields | INCOMPLETE: the other answers are collected and shown to signed-in viewers of a visible profile, and the policy doesn't say so | 0459 (ethnicity private; lifestyle answers Dating-only) + 0463 (diet private unless shown; cultural values Dating-only if shown) + client floor Build 90 |
| 2 | What a message notification contains | "a device token used solely to deliver notifications about new matches and messages" | INCOMPLETE: today the notification carries the sender's name and the start of the text through Expo/Apple, undisclosed | 0456 (generic by default; previews only if turned on; disappearing chats never) |
| 3 | Copy of your data | Rights to access on request ("contact us") | TRUE (incomplete: the in-app export exists but isn't mentioned) | 0457 + 0461 + the streamed export-data (2026-12-12) |
| 4 | Retention | Crossed-paths periods; messages while active; deletion except legal/safety | INCOMPLETE: Nearby's own encrypted backups (2026-11-27/28) are not mentioned | Backups 35 days: can publish NOW once the schedule is adopted (no migration; owner approved 2026-12-12). Event logs 180 / 90 / 7 days: after 0458 + 0460. Deleted-account id 13 months: after 0462 |
| 5 | Live location share (date check-in) | Not mentioned (only Crossed Paths + gathering points) | INCOMPLETE: the share exists today and its last position is kept until account deletion | 0453 + 0455 (max 3 h, cleared when it ends) |
| 6 | ID verification photos | "permanently deleted if you delete your account" | TRUE (incomplete: kept until then) | 0400 (7 / 30 / 60-day limits) |
| 7 | Service providers | Supabase, AWS, Brevo, Twilio, PostHog, Sentry, Apple, RevenueCat, Google Maps | INACCURATE BY OMISSION today: Expo (push delivery, live), GitHub Pages (website, live), Cloudflare Turnstile (sign-in check, in Build 87+), Anthropic (AI features, whenever funded), GIPHY (chat GIFs) | Publish NOW. Google Web Risk with 0373; Stripe / Resend only when live |
| 8 | Deletion at providers + subscriptions | "we delete your profile information, photo(s), and associated data" | INACCURATE for RevenueCat today: production's delete-account doesn't delete the RevenueCat customer | "Deleting your account doesn't cancel an App Store or Google Play subscription; cancel it there" can publish NOW (true whatever is deployed). "We also delete your subscription record at RevenueCat (we retry until it is confirmed)": after delete-account redeploy + 0465 |
| 9 | Sexual orientation | Optional, "share ... on your profile, entirely at your discretion" | TRUE today (shown if filled in) | 0439: "private unless you choose to show it" |
| 10 (new) | Who sees Dating information | Not mentioned | INCOMPLETE: today any signed-in account can read Dating rows and dating fields | 0463 + client floor Build 90: "Only people who use Dating can see Dating profiles; your gender preference is private unless you show it" |
| 11 (new) | Signing out on a shared phone | Not mentioned | Today (Build 87/89): most account data stays on the phone after sign-out | Build 90 as the only build in use + 0464 (one account per phone for notifications) |
Publish-now candidates (true today, no deploy needed): rows 4 (backups, once adopted), 7, and row 8's subscription sentence.
Everything else is published with its migration (deploy.js's `release-gate: privacy` refuses otherwise).

## 9. D3: who can discover people who use Dating (owner APPROVED 2026-12-12; BUILT as 20270463, tested locally; staging + device + production: NOT yet)
Before 0463 (code at 0459): the Dating rows required the PERSON SHOWN to be in Dating but not the VIEWER, so an account that
never joined Dating could call `browse_dating_candidates` directly and receive Dating cards; the general people view showed
relationship intention, connection goal, gender identity and genders wanted to every viewer.
As built (owner's rules, all in the database, so a modified client gets the same answer):
| Owner rule | 0463 | Journey `datingPrivacy` case |
|---|---|---|
| Only people in Dating discover Dating profiles | Dating rows need `private.viewer_in_dating()`; admins keep only the moderation read | "people not in Dating get no Dating rows, by any path" |
| Joining Dating doesn't show every sensitive field | lifestyle answers + cultural values only when the person switches each on for Dating | "shown answers ..." |
| Accepted friends get nothing extra | intention / identity / "Date" goal only when BOTH are in Dating; friendship ignored | same case ("friendship grants nothing extra") |
| Matching preferences private unless shown | interested-in only with its own Dating switch on (default off); show_me never sent; matching via the server's yes/no `wants_me` | "a Dating viewer ...", "mutual matching still works" |
| Leaving / pausing removes from new discovery at once | no separate pause exists: leaving = changing "What are you looking for?"; takes effect on the next read, as viewer and as person shown | "leaving Dating takes effect at once" |
| Blocks override everything | every view filters blocks both ways | "a block hides everything, both ways" |
| Existing matches keep chat + general profile | chat + general profile kept; Dating fields follow the rule | "an existing match keeps its chat ..." |
| Direct API reads | profiles column grants removed for intention + goal | "direct profiles reads give nothing dating-related" |
Accounts covered: non-Dating, Dating, left Dating, existing match, accepted friend, stranger, blocked (both ways). Rolled back,
9 of the first 10 cases fail (run before the 11th case, the match one, was added). Needs Build 90 as the floor (builds <= 89
read the hidden preference columns for their gender check).
