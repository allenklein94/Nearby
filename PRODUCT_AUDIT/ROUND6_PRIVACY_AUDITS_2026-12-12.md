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
- Proposed schedule (owner to approve; counsel L7): keep each encrypted production backup 35 days, except the latest one
  taken before each production deploy batch, kept until the next batch is verified, never longer than 12 months; the owner's
  downloaded copies follow the same dates. Access: only the owner (passphrase) + this workspace's file owner.
- Restore respects deletions: **FIXED** by 20270462. Procedure (to add to the backup runbook): 1) restore into an isolated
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

## 9. D3: who can discover people who use Dating (explanation for the owner; nothing changed)
Current behaviour (code, at 0459): the Dating rows require the PERSON SHOWN to be in Dating, verified, visible, not blocked
and discoverable; they do NOT require the VIEWER to be in Dating. The app only shows Dating to people in Dating, but an
account that never joined Dating can call `browse_dating_candidates` through the API and receive Dating cards (photo, bio,
age, gender identity, who they want to see, height, interests), capped by 0382's served-profile limits. The general people
view also shows `relationship_intention`, `connection_goal`, and a Dating person's gender identity / genders they want to see
to every viewer. Privacy implication: someone who never joined Dating can learn who is dating and whom they want to meet.
Recommended (one migration + journey, about 0459's size): (a) Dating rows only when the viewer is in Dating too
(`private.viewer_in_dating()`, already built); (b) in the general people view, those Dating-only fields only to Dating
viewers or accepted friends/matches. Effects: leaving Dating hides Dating cards at once; Friends unchanged. Old builds: a
non-Dating account's app never asks, so no visible change. **Needs the owner's yes before it is built.**
