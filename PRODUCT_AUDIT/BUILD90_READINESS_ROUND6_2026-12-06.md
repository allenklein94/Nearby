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
| 0460 retention run log + preview | yes | 7/7 (rollback fails) | NO (needs a new staging token) | n/a | no |
| 0461 paged export + own files (7-day links) + export-data | yes | journeys 13/13, builder 7/7, scale 72 MB in 11 s | HTTP harness ready; old function 13 pass / 3 expected fails; new NOT verified | no | no |
| 0462 deleted-account record + restore re-deletion | yes | 4/4 (rollback fails) | NO | n/a | no |
| delete-account RevenueCat deletion | yes | deno check + guards | NO | n/a | no (needs REVENUECAT_SECRET_API_KEY) |
| export file deleted from the phone after sharing | yes | 3/3 | n/a | no (Build 90) | no |
| permission texts, 11 languages | yes | guard 8/8, expo config resolves | n/a | no (Build 90) | no; 10 languages await native review |
| 0463 D3 Dating only for Dating users; diet private (+ Show on my profile); cultural values private (+ Dating) | yes | datingPrivacy 11 cases (incl. match chat after leaving), 9/10 fail rolled back; rollback 0 diff | no | no (Build 90, floor 90) | no |
| 0464 sign-out: one account per phone for pushes; seen markers per account | yes | accountDeviceHandoff 4/4, rollback 0 diff | no | no | no |
| Sign-out gaps (2026-12-12): interrupted sign-out finished at launch/sign-in; notifications, badge, background location, live share, memory caches | yes (app) | 24/24 | n/a | no (Build 90) | no |
| 0465 provider deletion: only RevenueCat's 404 confirms; retried hourly; alert 48 h; app says pending; subscription warning + Manage subscription | yes | providerDeletionRetries 5/5 (fails rolled back), rollback exact, deno clean | no (needs REVENUECAT key on staging) | no | no |
| Export streamed (256 MB edge memory limit found: 308 MB -> 109 MB) + app refuses incomplete file | yes | builder 11/11, journeys 13/13, Deno measurement | NOT verified (staging token) | no | no |
| Backup restore: deletion record from outside the restored DB; script refuses otherwise | yes | real restore proof 13/13 | n/a | n/a | n/a |
| Unencrypted dumps | staging dump shredded (approved); PRODUCTION dump from 2026-11-25 found, awaiting owner | - | - | - | - |
| R6-5a phone data cleared after account deletion (allowlist) | yes | guard 4/4 | n/a | no (Build 90) | no |
| R6-5 deletion / R6-6 ID / R6-7 backups / R6-8 providers / R6-9 policy / R6-11 legal pack | documented + the fixes above | - | - | - | - |

## E. Log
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
