# M5 staging alert evidence (gate M5: 0443 alerts seen end to end on staging)

Staging = `nearby-staging` (hxsioiiulubavhogzipo). Production untouched (ledger still at 0349). Times UTC.

## M5-7 stalled/paused moderation job (2026-12-13): **FAIL -> defect found, fix 20270469 STAGED**

| Step | Result |
|---|---|
| Pause `screen-gathering-memories` (cron active = false) | 13:33 |
| Watchdog `check-moderation-jobs` runs while paused | 13:45 run SUCCEEDED and opened NOTHING (no incident, no alert) |
| Job switched back on | 13:46; clean runs since (13:53, 13:54 ... checked 13:54:56: active = true, last runs succeeded) |
| Incident closes automatically | n/a: none was ever opened (nothing to close) |

Cause: 0443's `private.check_moderation_jobs()` reads only jobs with `cron.job.active = true`, so a paused monitored job is
skipped forever, however long it stays off. Fix: **20270469_watchdog_paused_jobs** (commit f94a9fb08): a monitored job present
in pg_cron but not active = `job_missed` at once ("It has stopped running on schedule."), one alert, then the usual daily
reminder; recovery alert once it is active and has run cleanly. Journey `moderationMonitoring` gains 2 cases (paused opens once;
resumed recovers once). Local verification: see the readiness section of `PRELAUNCH_MASTER_CHECKLIST_2026-12-06.md` (J).
M5-7 must be RE-RUN on staging after 0469 is deployed there (needs its own staging approval).

## M5-7 re-run with 0469 on staging (2026-12-13): **open PASS, inbox PASS, recovery FAIL -> defect, fix folded into 0470 (staged)**

Read-only checks at 14:32 UTC (staging ledger: 0468, 0469 recorded).

| Step | Result |
|---|---|
| `screen-gathering-memories` paused | no runs 14:05-14:16 (last 14:04, next 14:17) |
| Watchdog 14:15 run | incident **62** opened 14:15:00 (`job:screen-gathering-memories`, first + last kind `job_missed`, failure_count 1). PASS |
| Alert email | outbox row 13, `support@thisisnearby.com`, subject `[Nearby alert] The scheduled moderation job "screen-gathering-memories" is failing`, dedupe key `screening_outage:62:open:...`, SENT 14:16:00 (attempt 1). PASS |
| Actual inbox delivery | **CONFIRMED by the owner** (2026-12-13: received the email with that exact subject; only open incident on that job = 62). PASS |
| Duplicates | one open email for incident 62, no second row. PASS (so far) |
| Job resumed | active again, clean runs every minute from 14:17 |
| Automatic close at the 14:30 watchdog run | **FAIL**: run succeeded, incident 62 still open (`recovered_at` null), no recovery email |

Cause (function read live on staging): `check_moderation_jobs()` judges each job by its NEWEST `cron.job_run_details` row. The
every-minute job starts in the same second as the */15 watchdog (14:30:00.307 vs 14:30:00.304), so that newest row is the run
still in progress: neither `succeeded` nor `failed`, so the watchdog records nothing. The incident never closes, and a
failing every-minute job would never be flagged either. Staged 0470 had the same read. **Fix (commit 738969702):** 0470's
`check_moderation_jobs()` reads only finished runs (`status in ('succeeded','failed')`), as its `check_watchdog_alive()`
already did; a run hung past three intervals still counts as missed. Journey `alertingHardening` gains case `in_progress`
(clean finished run + newer running row = recovered; two failures + newer running row = failed). Local result: see v638.
### After 0470 on staging (owner approved 2026-12-13; deployed 14:36:47 UTC via deploy.js, rolled-back check first)

| Step | Result |
|---|---|
| Local before deploy (v638 + v638b) | replay 594/594; journeys 38/38 incl. in-progress + stuck-run cases; rolled back = exactly 0470's 13 cases fail; re-applied 38/38, schema identical |
| Function live on staging | finished-runs read present; anon/authenticated cannot execute; ledger 0470 recorded |
| Watchdog 14:45 run | incident **62 CLOSED automatically 14:45:03**. PASS |
| Recovery email | outbox row 15 `screening_outage:62:recovered:support@thisisnearby.com`, SENT 14:46:01 (attempt 1). PASS |
| Duplicates | incident 62 has exactly 2 emails: one open (row 13), one recovered (row 15). Row 14 does not exist (sequence gap, no email). PASS |
| Recovery email in the inbox | **CONFIRMED by the owner**: "[Nearby alert] The scheduled moderation job \"screen-gathering-memories\" is working again", from Nearby Staging to support, 9:46 AM EST, body names incident 62 (job_missed, 14:45 UTC). PASS |
| Stuck in-progress run still detected | proven locally (journey `stuck`: last finished 10 min ago + running 9 min on a 1-minute job = `job_missed`; a 1-second-old run = healthy). Not forced on staging (would need a job made to hang) |

Repeat cycle: job paused 14:46:27 UTC; expected open at the 15:00 run, resume right after, recovery at the 15:15 run (results below).

### Repeat cycle result (read-only check 2026-12-13 21:3x UTC): **PASS, M5-7 CLOSED**

| Step | Result |
|---|---|
| Job paused | no runs from 14:47 to 15:25 (last 14:46:00, first back 15:26:00) |
| Watchdog 15:00 run | incident **63** opened 15:00:01 (`job:screen-gathering-memories`, `job_missed`). PASS |
| Open email | outbox row 16 `screening_outage:63:open:support@thisisnearby.com`, SENT 15:01:00. PASS |
| Still down at the 15:15 run | the job was resumed late (~15:25, not right after 15:00), so 15:15 saw it still missing: failure_count 2 on the SAME incident 63, no new incident, no second email. Duplicate prevention PASS (stronger than planned) |
| Watchdog 15:30 run | incident 63 CLOSED automatically 15:30:01. PASS |
| Recovery email | outbox row 17 `screening_outage:63:recovered:...`, SENT 15:31:00. Exactly 2 emails for incident 63. PASS |
| Job afterwards | active, runs every minute (21:26 UTC: 10 runs in the last 10 minutes, last success 21:26:00) |
| Inbox receipt of incident 63's two emails | NOT confirmed (owner confirmed incident 62's failure + recovery emails only) |

Who resumed it: NOT the session. A one-shot safety job `m5-7-safety-resume` (jobid 96, `25 15 13 12 *`,
`cron.alter_job(<screen-gathering-memories>, active := true)`) created with the pause ran once at 15:25:00 and switched the
job back on; the session never came back to do it. So the self-restoring pause worked when the session didn't (that is why the
job was down ~39 min, not ~14). Its yearly schedule would have fired again on 2027-12-13, so it was removed after the check
(`cron.unschedule(96)`, 2026-12-13 ~21:40 UTC, via the Management API under the staging lock): 0 left, 67 jobs on staging,
`screen-gathering-memories` active. Rule for future pauses: always create the safety job together with the pause, and remove
it once the job is confirmed running.

M5-7 on staging: detection, incident, failure email (inbox confirmed for 62), dedupe, automatic recovery, recovery email
(inbox confirmed for 62), fresh repeat cycle: all PASS. Stuck in-progress run: proven LOCALLY only (journey `stuck`), never forced on staging.


## 0468 infrastructure alerts by email, staging (owner approved 2026-12-13)

| Item | Result |
|---|---|
| 0468 deployed via deploy.js | 2026-12-13 13:55:43 UTC, sha 202edb44...68ca4, commit 541c9c40a, ledger row recorded (rolled-back `--check` first: OK) |
| send-push deployed | 13:56 UTC from commit c807014bb (staging-only script path, ref checked) |
| Read-only after | 3 `private.alert_email_*` tables: 0 anon/authenticated grants; `claim_alert_emails` / `note_alert_email`: service_role only; cron `send-alert-emails` + `purge-alert-emails` listed. PASS |
| Switch-on (staging) | recipients `support@thisisnearby.com` + backup `delivered@resend.dev` (Resend's official test inbox); `function_url` = staging send-push |
| Open alert, email | test incident 60 (provider `m5-email-test`, opened 13:57:23): 2 emails queued, both SENT 13:58:01 (first attempt, ~40 s) |
| Backup recipient | both recipients received their own row and send (per-address dedupe key). PASS |
| Duplicate prevention | re-sending the same 'open' alert + a further failure on the open incident: outbox stayed 2; a second recovery call added nothing. PASS |
| Recovery email | incident 60 closed 13:58:21: 2 recovery emails SENT 13:59:00. PASS |
| Failed push, email still delivered | staging's only admin has no push token: the 3 admin pushes for these incidents stay `queued` (undeliverable) while every email was sent. The alternative channel carried the alert alone. PASS |
| Recipients get no admin rights | 0 recipient addresses have an account; admin count unchanged (1); recipients table has no foreign key; the only function reading it is `_screening_outage_alert`. PASS |
| send-push new action not callable by clients | POST `{"action":"send_alert_emails"}` with no auth = 401, with the publishable key = 401 (function checks the service-role key). PASS |
| Retry behaviour (live) | NOT FORCED: a recipient on `example.invalid` was ACCEPTED by Resend (HTTP success, asynchronous bounce), so no live send failure occurred. Retry + 24 h give-up remain proven only by journey `alertEmailChannel` (local). Limit: "sent" = Resend accepted it, never "delivered"; bounces are not visible to Nearby. |
| Inbox receipt | NOT VERIFIED by Claude (no mailbox access): owner to confirm the `[Nearby alert] ...` emails at support@thisisnearby.com (expected: 2 open + 2 recovered, 13:58-14:01 UTC). |

Cleanup: see the end of this file.

## Cleanup (2026-12-13 ~14:01 UTC, by recorded ids)
Removed: alert emails 1-12 for incidents 60/61 (10 rows), their 4 admin pushes, 3 failure rows + incidents 60, 61 (provider
`m5-email-test`), recipients delivered@resend.dev + m5-retry@example.invalid. Kept on purpose: support@thisisnearby.com as
staging's alert recipient, delivery on. Staging's pre-existing Anthropic incident (id 1) untouched.

## Edge functions + ops-heartbeat on staging (2026-12-13, owner approved after M5-7)

| Item | Result |
|---|---|
| Deploy (`scripts/staging/functions-deploy.sh`, staging ref only) | send-push v10 (JWT on), resend-webhook v1 + ops-heartbeat v1 (JWT off), from branch head 98cfdf494 |
| Before secrets | resend-webhook + ops-heartbeat answer 503 `not_configured`; send-push 401 without auth; the staging token gets 403 on production |
| HEARTBEAT_TOKEN set (owner approved 2026-12-13) | `provider-secrets.js set heartbeat` from the mode-600 token file, 21:39:54 UTC, staging only |
| No token / wrong token | 401 `unauthorized` (both). PASS |
| Healthy | 200 `ok: true`, no problems (watchdog last ok 10 min, email worker 0 min, 1 open incident = staging's Anthropic one). PASS |
| Unhealthy | one synthetic `failed` outbox row (id 18, `heartbeat-test@example.invalid`, never sendable) -> 503 `ok: false`, problems `alert_emails_failed`. PASS |
| Recovery | row 18 deleted by id -> 200 `ok: true` again. PASS |
| Outside caller | NOT ACTIVE: `.github/workflows/ops-heartbeat.yml` on branch `ops/heartbeat-workflow` (= main + that file only); needs the owner to add GitHub secrets HEARTBEAT_URL_STAGING + HEARTBEAT_TOKEN_STAGING (Claude's token can't: 403) and approve the merge into main. Until then a stopped database is NOT detected from outside |
| RESEND_WEBHOOK_SECRET | not set (waits for the separate staging Resend account) |

## Temporary-job cleanup check (2026-12-13 ~21:45 UTC)
No job named like test/m5/journey/safety/resume/tmp, and every job has a monitoring decision; `screen-gathering-memories`
active, 60/60 runs succeeded in the last hour; 0 test email rows, 0 test incidents.

## 20270471 on staging: first scheduled watchdog run (2026-12-13)

| Item | Result |
|---|---|
| Prediction before deploy | no new incident (all jobs active; monthly invoices 12 days old vs 32-day limit; purge-alert-emails new today, never ran = not missed; one failed resweep run needs two in a row) |
| Watchdog 21:45:00 run | succeeded; open incidents = only staging's Anthropic incident 1 (2026-11-19); 0 alert emails since the deploy. Matches the prediction. PASS |
| Coverage | 67 cron jobs, 67 monitored (15 earlier + 52 by 0471), 0 undecided, 0 unlabelled, 0 temporary jobs. The earlier "16 of 69" was off by one on both figures: before 0471 staging had 68 jobs = 15 monitored + 52 unmonitored + the temporary safety job; 69 could not be reproduced from the run history |
| Nine clean-up checks run directly (Management API, staging, each in its own exception block) | all 9 execute without error against staging's real tables; overdue rows = 0 for each. A POSITIVE detection is proven locally only (journey `watchdogCoverage`: a 3-hour-old presence report opens effect:purge-stale-presence-reports, closes once cleared); never forced on staging |
| New blind spot W9 | a clean-up check that ERRORS is skipped silently by the watchdog (exception -> skip), so a broken check (e.g. after a column rename) looks healthy. Proposal (not built): record an error as its own `effect:<job>` failure instead of skipping |
