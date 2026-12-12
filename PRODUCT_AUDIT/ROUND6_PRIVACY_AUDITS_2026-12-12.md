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
| Large accounts | DEFECT FOUND + FIXED. 0457's one call: 25k sent messages + 20k activity rows = 10 s / 25 MB, 75k + 50k = 34 s / 72 MB; the API role's 8 s statement limit would always refuse such an account. 20270461 reads in pages: same 25 MB account = 139 pages, slowest 93 ms, 1.6 s total | `scripts/replay/export-scale-local.js` (local) |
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