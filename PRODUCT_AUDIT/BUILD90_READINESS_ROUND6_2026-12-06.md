# Build 90 readiness + Round 6 privacy work (owner, 2026-12-06)

The one tracker for Round 6 and Build 90 readiness. Updated after every step (restarts). Branch `post-b89/website-fixes`
(worktree /workspaces/.nearby-verify/wt-p3). Rules for this round: NO Privacy Policy publication, production deploy, merge into
main, paid service or Build 90 without separate owner approval. Items get a status only from a test that ran here.

Status words: TODO / IN PROGRESS / DONE LOCALLY / TESTED ON STAGING / AWAITING PROD DEPLOY / AWAITING OWNER /
AWAITING PROVIDER ACCESS / AWAITING COUNSEL.

## A. Owner steps
| # | Item | Status |
|---|---|---|
| A1 | Staging sign-in renewal (temporary scoped token, renew to 2026-12-19, sign in once, revoke + 401 + shred) | AWAITING OWNER (token not saved, checked 2026-12-06 20:5x UTC) |
| A2 | Permission wording | APPROVED by owner 2026-12-06 (owner's own text, subject to the usage audit) -> R6-10 |
| A3 | iPhone checks one at a time: Set as Main Photo -> Dating Browse -> Manage Subscription (`IPHONE_CHECKS_2026-12-05.md`) | AWAITING OWNER |

## B. Round 6 technical items
| # | Item | First findings (2026-12-06, code reading) | Status |
|---|---|---|---|
| R6-1 | Sensitive profile fields | `SENSITIVE_PROFILE_FIELDS_AUDIT_2026-12-06.md`: orientation (0439) private by default incl. existing accounts, server-enforced in people_rows, no matching reader: VERIFIED journey personalInfoSharing 5/5 at 0457; birthday opt-in VERIFIED; matching preferences never exposed VERIFIED. Ethnicity (opt-out) and religion/substances/family plans in `basics` (to every signed-in viewer of a verified profile) = owner decisions D1-D3, recommendations given; nothing built. | AWAITING OWNER (D1-D3) |
| R6-2 | "Show message previews" setting, enforced before Expo | Audit (replay at 0456 + send-push + client): only TWO builders put message text or a sender into a push (1:1 `notify_new_message`, group-plan `notify_plan_message`); business conversation pushes were already generic; gathering + community chats send none; send-push passes title/body through unchanged; the only client notification is the local date check-in reminder (never leaves the phone); CORRECTED: Nearby HAS disappearing 1:1 chats (`matches.disappearing_mode` 24h / instant + cron `delete-expired-disappearing-messages`); 0456 now makes them ALWAYS generic whatever the setting (owner rule), and the switch's help text says so (11 languages). 20270456: default OFF for every account, rule applied per recipient before `_send_push` (so nothing reaches push_outbox or Expo). Settings > Messages switch (hidden until the column exists; 11 languages, native review). | TESTED ON STAGING (0456 deployed 2026-12-06 23:32 UTC; journeys 20/20 there). Locally: 8/8 fail rolled back; disappearing-rule mutation caught. Phone: TODO (Build 90); guard messagePreviewSwitch.test.js 3. Staging: TODO |
| R6-3 | Data export complete (existing export) | 20270457: ONE inventory of every person-linked table (183 found by `private.personal_data_tables()`: FK to profiles/auth.users or a person-named uuid column): 106 exported (own rows only; secrets + staff ids removed), 77 excluded with a reason (auth_internal, trust_safety, secret, other_person, business_record, staff_action: each a counsel question for R6-11). `export_personal_data` service_role only; export-data rewritten to call it, fails whole (the old one silently returned empty lists on a failed read). Files themselves not bundled (paths only). | TESTED ON STAGING at the database (0457 deployed; journey 6/6 there = every staging table classified). Locally 6/6 fail rolled back; probe table flagged. export-data edge function NOT yet deployed to staging (HTTP check with a signed-in test account waits for the staging sign-in renewal, A1) |
| R6-4 | Retention, scheduled server cleanup | 61 cron jobs already purge most logs (reports, sightings, presence, signals, moderation, offer evidence, raw ask text 180 d, outbox queued 7 d / failed 30 d, ...). Gaps found: domain_events + domain_event_notifications never purged; 'pending' outbox rows never purged. Dependencies: domain_events read only at insert + by the service-role intent_funnel view; notifications read by nothing after insert. 20270458 = one daily batched purge (events 180 d, notification rows 90 d, pending outbox 7 d). Full every-table retention schedule (R6-7 doc) still TODO. | TESTED ON STAGING (0458 deployed; journey 5/5 there; 5/5 fail rolled back locally); periods AWAITING OWNER |
| R6-5 | Account deletion re-audit (0391/0402/0403/0454 + storage, signed URLs, retries, partial failure, backups) | Round 5 staging 35/35 for 0454; signed-URL expiry + restore procedure open | TODO |
| R6-6 | ID document retention (0400 review, proposed periods) | 0400 staged | TODO |
| R6-7 | Backup retention + destruction + restore-respects-deletion procedure | no written schedule | TODO |
| R6-8 | Third-party provider inventory (verified vs assumed) | | TODO |
| R6-9 | Policy inconsistencies (live-location 3 h vs 24 h, outbox retention, AI availability, blocking, deletion, age screening, inactive signals, change notices, publication sequence) | Live location: the app only ever asks for 3 h (`startLiveTracking(3)`, the one caller DateCheckInModal); 0453's database cap is 24 h (direct API). Proposed: cap = 3 h | TODO |
| R6-10 | Permission purpose strings | DONE LOCALLY (app.json; Build 90 native change). Owner text kept except where code showed other uses: camera = profile, stories (photo+video), business moments, ID verification (chats + gathering covers use the library only, so not listed); library + videos, gathering memories, business media; microphone + video recording (camera video records sound); calendar first READS chosen calendars (occasion suggestions), so the owner's save-only text would be incomplete: 'Nearby looks at events on calendars you choose to share, to suggest occasions and plans, and lets you review and save planned activities to your calendar. You control which events are saved.' Contacts verified (numbers matched server-side, names stay on the phone, only a daily call count stored). Plugin defaults removed: reminders strings (no reminders feature), generic NSLocationAlwaysUsageDescription. Friend nearby = foreground only (covered by 'discover nearby people'). OPEN: iOS strings are English only (no `locales` in app.json): localizing = owner decision + native review; Android has no purpose strings, but Play needs an in-app prominent disclosure before background location (Settings Crossed Paths + DateCheckInModal ask directly): to check before an Android release. Guard nativePermissions.test.js 7 |
| R6-11 | Counsel question pack | | TODO |

## C. Permission messages (iOS; exact current text from app.json)
See the reply of 2026-12-06 / section 4 of `PRIVACY_SAFETY_ROUND5_2026-12-06.md`.

## D. Before asking for Build 90 approval
- The approval packet reflects 20270468 + 20270469 and the send-push change (owner 2026-12-13): their own rows in the migration packets (sha256 from the committed files), staging evidence (`evidence/m5-staging-outage.md`), and a FRESH full local run (compat 0349 -> 0469, replay, journeys, Jest, iOS export) at the commit that carries them; earlier runs (v629 and before) do not count for them. Both are server-only (no client change, no build floor): Builds 89 and 90 unaffected; send-push's new action is service-role only (401 for clients, checked on staging).
- Real-browser website pass + final staging verification after the last Round 6 commit
- Full local run (compat 0349 -> last, replay, journeys, Jest, iOS export)

## F. Round 6 status by level (2026-12-12; owner instruction of the same day). Detail: `ROUND6_PRIVACY_AUDITS_2026-12-12.md`
Levels: BUILT -> TESTED LOCALLY -> VERIFIED ON STAGING -> VERIFIED ON A DEVICE -> DEPLOYED (production). Production = 0349 for all.
| Item | Built | Tested locally | Staging | Device | Production |
|---|---|---|---|---|---|
| 0455 live share max 3 h | yes | 10/10 | 10/10 (2026-12-06) | no (Build 90) | no |
| 0456 message previews off by default + disappearing always generic | yes | 20/20 | 20/20 | no | no |
| 0457 export inventory (106 exported / 78 excluded) | yes | 6/6 | DB 6/6; old export-data still deployed | no | no |
| 0458 event-log purge (periods APPROVED 2026-12-12) | yes | 7/7 | ran 6x, deleted 0 events/notifications | n/a | no (prod preview: 0/0/0) |
| 0459 D1 ethnicity private / D2 dating answers Dating-only | yes | 8/8 + N6 journey updated | deployed 2026-12-06 | no (Build 90, client floor 90) | no |
| 0460 retention run log + preview | yes | 7/7 (rollback fails) | deployed 2026-12-12 23:54 UTC; journeys pass (2026-12-13, below) | n/a | no |
| 0461 paged export + own files (7-day links) + export-data | yes | journeys 13/13, builder 7/7, scale 72 MB in 11 s | deployed; journeys pass; export-data HTTP 31/31 (G5) | no | no |
| 0462 deleted-account record + restore re-deletion | yes | 4/4 (rollback fails) | deployed; journeys pass | n/a | no |
| delete-account RevenueCat deletion | yes | deno check + guards | NO | n/a | no (needs REVENUECAT_SECRET_API_KEY) |
| export file deleted from the phone after sharing | yes | 3/3 | n/a | no (Build 90) | no |
| permission texts, 11 languages | yes | guard 8/8, expo config resolves | n/a | no (Build 90) | no; 10 languages await native review |
| 0463 D3 Dating only for Dating users; diet private (+ Show on my profile); cultural values private (+ Dating) | yes | datingPrivacy 11 cases (incl. match chat after leaving), 9/10 fail rolled back; rollback 0 diff | deployed; journeys pass | no (Build 90, floor 90) | no |
| 0464 sign-out: one account per phone for pushes; seen markers per account | yes | accountDeviceHandoff 4/4, rollback 0 diff | deployed; journeys pass | no | no |
| Sign-out gaps (2026-12-12): interrupted sign-out finished at launch/sign-in; notifications, badge, background location, live share, memory caches | yes (app) | 24/24 | n/a | no (Build 90) | no |
| 0465 provider deletion: only RevenueCat's 404 confirms; retried hourly; alert 48 h; app says pending; subscription warning + Manage subscription | yes | providerDeletionRetries 5/5 (fails rolled back), rollback exact, deno clean | deployed; journey passes; real RevenueCat call NOT verified (needs REVENUECAT key on staging) | no | no |
| Export streamed (256 MB edge memory limit found: 308 MB -> 109 MB) + app refuses incomplete file | yes | builder 11/11, journeys 13/13, Deno measurement | 75k-message export 44.8 MB in 20.9 s, 31/31 (G5) | no | no |
| Backup restore: deletion record from outside the restored DB; script refuses otherwise | yes | real restore proof 13/13 | n/a | n/a | n/a |
| 0466 + 0467 deletion record outside the database (R2) | yes | 51/51 local proof | mirroring ON 2026-12-13: 12/12 sent, reconcile 12/0, recovery + repeat runs, hourly check passes, bucket 13 objects (owner) | n/a | no (deploy 0466+0467 together) |
| Unencrypted dumps | staging dump shredded (approved); PRODUCTION dump from 2026-11-25 found, awaiting owner | - | - | - | - |
| R6-5a phone data cleared after account deletion (allowlist) | yes | guard 4/4 | n/a | no (Build 90) | no |
| R6-5 deletion / R6-6 ID / R6-7 backups / R6-8 providers / R6-9 policy / R6-11 legal pack | documented + the fixes above | - | - | - | - |

## G. Round 6 follow-up (owner paste, 2026-12-12 evening) + BUILD 90 SCOPE FREEZE

**Scope freeze (owner, 2026-12-12):** Build 90 = `post-b89/website-fixes` at the commit the owner approves. Nothing new is added
unless a material security, privacy or functionality defect is found. No broad audits. Still separate approvals: production
deploy, merge into main, website publish, Privacy Policy publication (stays unpublished pending counsel), spending, Build 90.

| # | Item | Status |
|---|---|---|
| G1 | Remove the 2026-11-25 plaintext production dump + its connection string | DONE (owner approved; record = audit doc section 7: encrypted 11-27/11-28 backups present + sha256 match; temporary DB role gone; never in Git; no other local copy). Residual exposure NOT checkable from here: GitHub's storage of this codespace disk (ends when the codespace is deleted), any copy downloaded by the owner. Safeguard `scripts/backup/plaintext-guard.sh` (4 tests). |
| G2 | Deletion record OUTSIDE the database (gap between backups) | DONE LOCALLY: 20270466 outbox + trigger (every deletion path) + `mirror-deletions` (retry 1/5/15/60 min, daily reconciliation, admin alert after 1 h unsent / 36 h unreconciled) + restore gate (restored copy closed to the API and sign-in until reconciled with the outside record). Stored: keyed hash of the id as the name, encrypted deletion time as the content, nothing else. Local proof `deletion-record-local.sh` 51/51 (twice; covers full loss = reconcile from the store alone, older backup, deletions after the backup, store unreachable, no record named, interrupted restore); journeys 72/72. OFF until the owner picks the store (G2a). One deliberate escape hatch: the gate opens without a record only when the operator types an exact risk sentence, kept as the record (for the case where the outside store itself is lost). |
| G2a | Where the outside record lives | AWAITING OWNER (new service = separate approval). See options below. |
| G3 | Staging access | NEW TEMPORARY TOKEN IN USE (2026-12-12/13): staging 200, production 403, file 600 + gitignored; also reads staging logs (analytics endpoint). Revoke at the end of the round. Earlier: `.claude/staging-access-token` (Nov 30) answers 401 on staging AND production (checked 2026-12-12 20:4x UTC): dead. Steps below. |
| G4 | Seven stale tests | REVIEWED: reflect approved behaviour, nothing unrelated weakened (verdict below). |
| G5 | Real staging data export (large account, authorization, interrupted download, link expiry, completion marker) | VERIFIED ON STAGING 2026-12-13 00:51-00:53 UTC: `export-data-staging-api.js` 31/31 (log /workspaces/.nearby-verify/v631/export-staging3.log). 75,000-message account: HTTP 200, 44.8 MB, 20.9 s, every message once, completion marker; no worker-limit/memory error in the function log (memory itself is not reported by the platform; local measurement 110 MB vs the 256 MB limit). See log entry 2026-12-13. |
| G6 | RevenueCat deletion + retry | Test method below; AWAITING OWNER (separate RevenueCat project). |
| G7 | Staging migrations 0460-0466, sign-in renewal | AWAITING STAGING ACCESS, then the usual per-migration staging codes. 0466 on staging stays OFF (no store) unless G2a is done first. |

### G2a. Options for the outside deletion record (recommendation: A)
- **A. Cloudflare R2 (recommended).** A different company from Supabase, so losing the Supabase project doesn't lose it. The
  domain already runs on this Cloudflare account. Usage is tiny (one ~100-byte object per deleted account), inside the free
  allowance; Cloudflare asks for a payment method to turn R2 on. One private bucket + an API token limited to that bucket.
- **B. AWS S3.** Same independence; costs cents a month; an AWS account is already planned for staging moderation (keep
  production and staging separate users/buckets).
- **C. Supabase Storage in the production project.** No new service, but NOT independent: it disappears with the project.
  Protects only against restoring an old backup, not against losing the project. Not enough on its own.
After the choice (each its own approval): bucket + bucket-only key; secret `DELETION_RECORD_KEY` (32 random bytes, also kept in
the password manager: a restore after total loss needs it); 0466 deployed in number order + `mirror-deletions` deployed; switch
on (`private.deletion_record_settings.function_url`); one real deletion on staging seen in the bucket.

### G3. Staging token: two different tokens, not a moved path
- `.claude/staging-access-token` = the ordinary staging-only token (migrations through `deploy.js --target=staging`, journeys,
  API tests). Dead now.
- `.claude/staging-auth-token` = a short-lived token that may change Auth settings, used only by `renew-test-otp.js`, revoked
  after each renewal (absent since 2026-12-02).
- For this round, recommended: ONE temporary token covering both, saved at `.claude/staging-access-token`, revoked at the end
  (`renew-test-otp.js` is pointed at it with `NEARBY_STAGING_AUTH_TOKEN_FILE`). Project `nearby-staging` only (never "all
  projects"); permissions: Database read + write, Edge Functions read + write, Secrets read + write, Auth config read + write,
  Project admin read + write (Supabase refuses Auth config writes without it), Analytics/logs read; expiry 7 days.
- Before any change, Claude checks: staging 200, production 401/403. At the end: owner deletes it, Claude checks 401 on both
  and shreds the file.

### G4. Stale-test verdict
dataExport: stronger (a file without the completion marker is refused and never written). discoverSession: the pattern now
allows a `{` after `SIGNED_OUT` (sign-out does several resets) and still requires `discoverSession.clearAll()`. friendNearby,
hostFamiliarity, sponsoredPlacementGuard: each "only these files may touch X" guard admits exactly one more file, the sign-out
reset module, pinned to one named reset import; `accountMemory.test.js` proves that module imports only `{ resetX }` names and
calls no database, network or storage (mutation fails it). No assertion elsewhere was removed or loosened.

### G6. RevenueCat: safest test (never production customers or subscriptions)
1. Retry logic without RevenueCat: already proven (journey providerDeletionRetries 5/5: failure, unconfirmed 200, 404 confirms,
   48 h alert).
2. Real API: a SEPARATE RevenueCat project "Nearby Staging" (free plan) holding only the staging app
   (`com.allenklein.nearby.staging`), App Store sandbox purchases only (sandbox tester, no money). Its secret key set on
   staging only (needs a `revenuecat` slot in `provider-secrets.js`, which must refuse production's key: one-line change,
   built when approved). Production's RevenueCat project and key are never used.
3. Steps: a fresh staging test account opens the paywall (creates the customer) -> deletes the account -> RevenueCat answers
   200 (queued) -> recorded pending -> the hourly re-check gets 404 -> confirmed. Retry: run once with a wrong key (401
   recorded, account still told "pending"), restore the key, the next hourly run confirms.
4. Subscription warning: sandbox subscription on the staging iPhone build (Build 90), then delete: the warning + Manage
   subscription line appear.


### G8. Owner decisions + closures (owner paste, 2026-12-12 night)
APPROVED: one combined temporary staging-only token (minimum permissions, 7 days = maximum, revoked right after); Cloudflare R2
for the outside deletion record (separate staging + production buckets, keys and encryption keys; private; bucket-scoped keys;
key recoverable outside Supabase = the password manager); a separate free RevenueCat staging project, sandbox purchases only.
Still separate approvals: anything billable (R2 checkout), production, main, website, Privacy Policy, Build 90.

| # | Item | Status |
|---|---|---|
| G8a | Backups never put plaintext on persistent disk | DONE LOCALLY, plaintext-ram-local.sh 25/25 (2026-12-12 21:1x UTC). Pure `pg_dump \| gpg` streaming is not enough on its own: proving the backup restores needs a real restored copy of the data, and the archive bundles Storage files. So EVERY plaintext piece lives in a private tmpfs (`plaintext-guard.sh ram`, /run/nearby-backup, mode 700; refused when swap is on, since memory could then be paged to disk): temporary credentials, dump, fingerprints, logs, Storage files, passphrase, encryption scratch, and the restored copy (data directory + /tmp on tmpfs, read-only mount of the dump, Docker logging off). Disk gets only ciphertext (written as `.partial`, renamed after the proof) and non-personal records. A restart erases everything else. Test `plaintext-ram-local.sh` (canary in a stand-in database; every file changed on any persistent filesystem scanned after each scenario): see log. |
| G8b | Deletion completed but outside record not yet written (total loss in between) | CLOSED LOCALLY by write-ahead: with the store configured, delete-account writes the entry and reads it back BEFORE deleting anything; if that fails, nothing is deleted and the person is told it failed (never "done"); counted as failure step `outside_record` (0466 widened the check). Withdrawn only when the deletion then fails before anything was deleted; once the profile is gone the entry stays (a restore finishes the deletion). A partly configured store refuses. The trigger + mirror stay as the second path. |
| G8c | Typed risk sentence opening a restored copy | REMOVED. Normal open = reconciled with a complete record (outside store or live database) + every match gone. Without one: reviewed procedure only (reconcile with every source that exists, or `--no-outside-record`; written reason; `restore-gate.js review` prints for the owner what is approved + a code bound to this restore and reason; open with `NEARBY_RESTORE_APPROVAL`). Until then API closed + sign-in blocked; emergency work in isolation only. Limit stated: a superuser can always change grants by hand; the gate prevents accidental opening, not a deliberate operator. |
| G8d | R2 pricing (Cloudflare docs, read 2026-12-12) | Free each month: 10 GB-month Standard storage, 1 M Class A (writes, lists), 10 M Class B (reads); egress free; deletes free; no minimum on Standard. Beyond: $4.50 / M Class A, $0.36 / M Class B, storage $0.0185/GB-month for subscriptions started from 2027-01-01. This use: about 100 bytes + 3 requests per deleted account + one daily list: inside the free tier for any foreseeable size. NOT confirmed by the docs: whether R2 checkout asks for a card; the owner sees it on the checkout screen before anything is billable. Recommended bucket settings: private (no public access, no r2.dev URL), lifecycle rule deleting objects after 400 days (the database record is 13 months), NO bucket lock (it would block the withdraw of an entry whose deletion failed). |

## E. Log
- 2026-12-13 02:3x UTC: staging journeys for 0460-0467 (`eventLogRetention`, `personalDataExportPaged`, `personalDataExport`,
  `deletedAccountRecord`, `datingPrivacy`, `sensitiveProfileFields`, `profileColumnPrivacy`, `datingConsent`,
  `profileAntiScraping`, `accountDeviceHandoff`, `sharedDeviceSignal`, `pushTokenPrivacy`, `providerDeletionRetries`,
  `deletionRecordMirror`): 14/14 suites, 112/112 tests, rolled back, mirroring on (log /workspaces/.nearby-verify/v633).
  Staging ledger: 0455-0467 all recorded. Test sign-in code already renewed: 1 number, valid to 2026-12-25 23:59 UTC
  (`renew-test-otp.js status`, combined token; production refused it, 403). Full local run after 0467 started (v634).
- 2026-12-13 ~01:2x UTC: Messages switch VERIFIED ON STAGING through the real API, 13/13 (`message-mute-staging-api.js`,
  log /workspaces/.nearby-verify/v632/mute.out): Messages on = 1 push queued per message; B turns Messages off with its
  own sign-in (stored muted) = 2 more messages queue NOTHING (the outbox is the only path to send-push, so nothing can be
  delivered); back on = pushes again; A's call never changes B's switch; cleanup 0 left. Not checked: arrival/absence on a
  real phone (Build 90 device test).
- 2026-12-13 00:3x-01:0x UTC (owner approved deploying export-data, delete-account, mirror-deletions to nearby-staging only):
  deployed 2026-12-12 23:59 UTC by explicit ref hxsioiiulubavhogzipo (staging: export-data v7, delete-account v7,
  mirror-deletions v1; source unchanged since ee424f7d9, 20:58 UTC). Production re-checked after: export-data v10 and
  delete-account v9 unchanged (same timestamps), no mirror-deletions. Mirroring OFF on staging (function_url null, no R2 /
  deletion-record secrets). Token re-checked: staging 200, production 403; logs readable.
  First large-account run (00:04 UTC) FAILED: HTTP 546 after 150 s. Cause = the TEST, not the export: its seed inserted
  75,000 messages through the triggers, queuing 75,000 pushes to test account B (it flipped the legacy notify_dating
  column, which is derived from the Messages mute group and doesn't gate message pushes: by design, 20270260), and their
  delivery saturated staging during the export. Proof: rolled-back probe on staging, all 144 page calls for 75,000
  messages = 11.8 s database time, slowest page 0.4 s. The run had died before cleanup: removed 2 test accounts, 2 profiles,
  2 photo files, 75,002 messages, 75,002 queued pushes (recount 0). Harness fixed: bulk seed with triggers off
  (session_replication_role = replica), batched cleanup. Rerun 31/31 (G5). Privacy checks in it: none of B's rows, no
  secret or credential values, B's export = B's own, no token / forged token 401, the 4 database functions refuse a
  signed-in client asking for B, tampered + expired links refused, 7-day link expiry, interrupted download not valid JSON.
- 2026-12-12 21:1x UTC: owner approved token/R2/RevenueCat. Built: RAM-only backups (25/25), write-ahead deletion record, reviewed restore (no typed sentence), staging secret groups `revenuecat` + `deletion-record`. NOT yet run after these edits: deletion-record-local.sh (new reviewed/total-loss/write-ahead cases), full Jest, journeys. RevenueCat store-subscription test: staging app never buys (by design): owner decision needed.
- 2026-12-12 20:47 UTC (v627): full Jest 680 suites, 9,287/9,288: the one failure = `edgeFunctionKeys` guard not naming the new staged `mirror-deletions`; named (036bc5558), guard 68/68 incl. its no-JWT-secret + shared-key checks. From-scratch replay through 0466: 590/590; ALL journeys 173/173 suites, 1,792/1,792.
- 2026-12-12 20:4x UTC: owner paste (backup + deletion record + staging + freeze). Found G1, G2 (51/51), stale-test review already committed before a restart; added section G (store options, token steps, RevenueCat plan, freeze). deno.lock v4 rewrite from a deno check reverted. Full Jest + full journeys with 0466 re-run (v627).
- 2026-12-12 19:30-19:45 UTC: v625 resumed after a codespace restart (Jest had died mid-run). Compat 0349 -> 0465 exit 0,
  replay 589/589, journeys 1786/1786; changed journeys rerun at a960c3d7d 33/33 (datingPrivacy incl. the match case,
  accountDeviceHandoff, providerDeletionRetries, export). Jest found 7 stale tests in 5 suites, no behaviour defect:
  4 guards flagged the new sign-out memory reset (`accountMemory.js`) -> each now allows it only while it imports just the
  reset function; the export test's fixture predated the "complete" marker (fixed + new case: an incomplete file is refused
  and never written; mutation caught); the Discover session test's pattern predated the sign-out block. iOS export clean.
  Audit doc section 9 (D3) brought up to date (approved + built; friends get nothing extra); legal L8 = 35 days approved.
  Full Jest after the fixes: 679/679 suites, 9,278/9,278 tests (19:38 UTC).
  Staging Management token still 401 (checked 19:3x UTC).
- 2026-12-12 19:05 UTC: final run v625 started at 1b082dc59 (compat 0349 -> 0465, replay, journeys, Jest, iOS export).
- 2026-12-12 ~18:30-19:30 UTC: 0465 + app; export streaming; backup restore fix + proof; sign-out gaps; staging dump shredded;
  production dump found (not touched); policy reconciliation §8b; legal L13-L16. Codespace restarted ~18:40 (containers revived).
- 2026-12-12 13:57 UTC: v624 restarted (the 13:49 run died with a codespace restart; logs of the dead start in v624-dead). R6-5a built (e0cf2dbb0; the run's Jest includes it). Staging test sign-in code EXPIRED 2026-12-09: renewal now targets 2026-12-26.
- 2026-12-12: owner decisions D1/D2 (= what 0459 built), periods approved, translations ordered. Built 0460-0462, export-data paged, delete-account RevenueCat, export file cleanup, 11-language permission texts, audits R6-5..R6-9 + legal pack. Final run v624 started 13:49 UTC.
- 2026-12-06 23:32 UTC: 0455-0458 deployed to STAGING only via deploy.js (staging codes from each committed hash; ledger rows recorded). Journeys on staging: liveTrackingCleared, accountDeletionNotifications, eventLogRetention, messagePreviewPrivacy, planMessagePush, personalDataExport, shareGatheringInChat = 44/44 (log /workspaces/.nearby-verify/r6-staging-journeys.log). Production untouched (0349).
- 2026-12-06: 0456 corrected (disappearing chats exist: always generic). R6-1 audit doc (D1-D3). R6-4 = 20270458.
- 2026-12-06: R6-2 switch committed + guard; 20270456 packet + post-deploy rows. R6-3 = 20270457 + export-data rewrite (see row).
- 2026-12-06: 20270455 live share max 3 h (insert capped, end never extended for any role, one-off shorten) DONE LOCALLY: journey liveTrackingCleared 10/10, rolled back 10/10 fail, re-applied 10/10; packet + post-deploy entry; Jest 670/9,206. Staging: deployed 2026-12-06 23:31 UTC, journey 10/10 there.
- 2026-12-06: R6-10 permission strings applied (see row); `expo config` resolved output checked.

## 2026-12-13: deletion record mirroring switched on (STAGING ONLY, owner approved)

- R2 (owner): bucket-only token checked (staging 200, three other buckets 403), write/read/delete test passed, six staging
  secrets set, lifecycle rule = whole bucket, delete after 400 days (seen in the Cloudflare dashboard; not readable from here).
- The first `DELETION_RECORD_KEY` was exposed in a screenshot. Before anything used it (mirroring off, 0 sent) it was replaced
  by the owner with `provider-secrets.js rotate-record-key` (01:52:30 UTC, the only secret changed); Bitwarden copy = staging
  by digest (`verify-record-key` MATCH). No record was ever written with the exposed key.
- Switch-on 01:58:21 UTC (`function_url` = staging's mirror-deletions): 12/12 sent on the first attempt, no errors.
- DEFECT FOUND: the reconciliation returned 500 ('requeue_deletion_records: UPDATE requires a WHERE clause'; pg-safeupdate is
  loaded for API sessions, not in local replays). FIXED by **20270467** (`where singleton`), deployed to staging 02:05:39 UTC
  via deploy.js (ledger row, approval ref = owner chat 2026-12-13). Rollback + re-apply tested in a rolled-back transaction:
  rollback restores 0466's body, re-apply identical. **0466 and 0467 must be deployed to production together (0467 right after
  0466, same session, before switch-on), each still with its own production approval.**
- After the fix: reconcile 200 {known 12, missing 0}; `last_reconciled_at` 02:05:57 UTC; `check_deletion_records()` raises nothing.
- Recovery test (controlled test id 00000000-0000-4000-8000-00000d0e0467, not an account): recorded as sent but never uploaded
  -> reconcile {known 13, missing 1}, row re-queued ('missing from the outside record') -> re-sent at the next minute ->
  reconcile {13, 0}; two more reconciliations: no row changed, no send call. Test row then removed from the database;
  its bucket entry stays (the mirror never deletes) until the 400-day rule: **bucket = 13 objects (12 real + 1 test)**.
- Same-bug scan: 1,212 plpgsql/sql functions on staging; only two other bare UPDATE/DELETE, both never run through the API
  (`sync_category_code_dependencies` = direct SQL; `purge_account_security_events` = cron, no API grant). Guard
  `src/utils/migrationSafeUpdate.test.js`: every migration UPDATE/DELETE needs a WHERE, except reviewed one-time/cron cases.
- Hourly check: the 02:29 UTC run (first since switch-on) SUCCEEDED (it raises if any record is unsent after 1 h or the last
  reconciliation is > 36 h old); 12/12 sent, 0 unsent, `last_reconciled_at` 02:10:37 UTC.
- Cloudflare (owner, checked in the dashboard 2026-12-13): staging bucket holds exactly 13 objects, names are hashed, public
  access disabled, Standard storage, 400-day delete rule present. PASSED (owner-verified; not readable from here).
- Synthetic test entry vs a future restore (code + staging data, 2026-12-13 02:3x UTC): it cannot interfere. Restore
  (`reapply-deletions.js --deletions-store` -> `deletedAmong`) hashes only the ids of accounts that EXIST in the restored copy
  and acts on those found in the bucket; an extra bucket entry is never read back as an id (names are keyed hashes, one-way)
  and nothing in the restored copy hashes to it: the test id 00000000-0000-4000-8000-00000d0e0467 was never an account
  (staging: 0 auth.users, 0 profiles, 0 deleted_accounts, 0 outbox rows; production never had it). Daily reconciliation only
  checks database -> bucket (`deletion_record_ids`, 12 rows), so the extra entry is never counted missing or re-queued; and
  `requeue_deletion_records` only queues ids present in `private.deleted_accounts`. Only visible effect: the restore dry run
  prints 13 bucket entries for 12 deletions on staging. Staging bucket only; production gets its own bucket and keys.
- First scheduled reconcile (05:23 UTC): pending, watched.
